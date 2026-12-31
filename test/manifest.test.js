import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setupDom } from './harness.js'

setupDom()

const { ModuleResources, versionedHref } = await import('../src/resource.js')
const { ModuleContextManager } = await import('../src/module.js')
const { NativeExecutor } = await import('../src/execution/native.js')
const {
  ModuleManifests,
  manifestClosure,
  MANIFEST_PRELOAD_LIMIT,
} = await import('../src/manifest.js')

function resources(scoped = '/mod', unsafe = false) {
  return new ModuleResources({
    scoped,
    origin: 'http://localhost',
    unsafe,
  })
}

function preloadURLs() {
  return [...document.head.querySelectorAll('link[data-vhtml-manifest]')].map((link) => link.href)
}

test('manifest loads once and missing/invalid hints fall back without throwing', async () => {
  const original = globalThis.fetch
  const requests = []
  globalThis.fetch = async (input) => {
    const url = new URL(String(input))
    requests.push(url.pathname)
    if (url.pathname === '/ok/manifest.json') {
      return new Response(JSON.stringify({
        schema: 1,
        deps: { 'env.js': ['./a.js', './a.js', 'https://cdn.example.com/x.js'] },
      }))
    }
    if (url.pathname === '/bad/manifest.json') return new Response('{bad')
    if (url.pathname === '/schema/manifest.json') return new Response('{"schema":2}')
    return new Response('', { status: 404 })
  }
  const store = new ModuleManifests()
  try {
    await store.load('/ok')
    await store.load('/ok')
    assert.equal(requests.filter((path) => path === '/ok/manifest.json').length, 1)
    assert.deepEqual(store.entries.get('/ok').value.deps['env.js'], ['./a.js'])
    for (const scoped of ['/missing', '/bad', '/schema']) {
      await assert.doesNotReject(store.load(scoped))
      assert.equal(store.entries.get(scoped).value, null)
    }
  } finally {
    store.clear()
    globalThis.fetch = original
  }
})

test('env and template preloads match native/setup URL identity and never execute', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({
    schema: 1,
    deps: {
      'env.js': ['a.js', 'b.js'],
      'a.js': ['c.js'],
      'b.js': ['c.js'],
      'c.js': [],
      'page.html': ['a.js'],
      'routes.js': ['b.js'],
    },
    hashes: {
      'env.js': '111111111111',
      'a.js': '222222222222',
      'b.js': '333333333333',
      'c.js': '444444444444',
      'page.html': '555555555555',
      'routes.js': '666666666666',
    },
  }))
  const store = new ModuleManifests()
  const native = resources()
  try {
    await store.load('/mod')
    store.prepare(native, 'env.js', 'env')
    store.prepare(native, 'http://localhost/mod/page.html', 'template')
    store.prepare(native, 'http://localhost/mod/routes.js', 'routes')
    assert.deepEqual(preloadURLs().sort(), [
      // env 入口自身、template depth 1、routes 入口自身带文件 hash；传递依赖一律裸 URL
      'http://localhost/mod/env.js?__v=111111111111',
      'http://localhost/mod/a.js?__v=222222222222',
      'http://localhost/mod/routes.js?__v=666666666666',
      'http://localhost/mod/a.js',
      'http://localhost/mod/b.js',
      'http://localhost/mod/c.js',
    ].sort())
    // Calling prepare again shares the same preload identities.
    store.prepare(native, 'env.js', 'env')
    assert.equal(preloadURLs().length, 6)
    assert.equal(document.querySelectorAll('script').length, 0)
    // clearScoped 同步移除 hash 注册表：清空后 versionedHref 不再命中
    store.clearScoped('/mod')
    assert.equal(versionedHref('http://localhost/mod/a.js'), null)
  } finally {
    store.clear()
    globalThis.fetch = original
  }
})

test('invalidation drops hints and scoped preload links; unsafe does not prefetch', async () => {
  const original = globalThis.fetch
  let requests = 0
  globalThis.fetch = async () => {
    requests++
    return new Response('{"schema":1,"deps":{"env.js":["a.js"]}}')
  }
  const store = new ModuleManifests()
  try {
    store.prepare(resources('/mod', true), 'env.js', 'env')
    assert.equal(requests, 0)
    await store.load('/mod')
    store.prepare(resources(), 'env.js', 'env')
    assert.equal(preloadURLs().length, 2)
    store.clearScoped('/mod')
    assert.equal(preloadURLs().length, 0)
    assert.equal(store.entries.has('/mod'), false)
    await store.load('/mod')
    assert.equal(requests, 2)
  } finally {
    store.clear()
    globalThis.fetch = original
  }
})

test('clear aborts an in-flight manifest request', async () => {
  const original = globalThis.fetch
  let aborted = false
  globalThis.fetch = (_input, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => {
      aborted = true
      reject(new Error('aborted'))
    }, { once: true })
  })
  const store = new ModuleManifests()
  try {
    const ready = store.load('/mod')
    await new Promise((resolve) => setImmediate(resolve))
    store.clear()
    await ready
    assert.equal(aborted, true)
  } finally {
    store.clear()
    globalThis.fetch = original
  }
})

test('module discovery starts manifest and env together without awaiting a slow hint', async () => {
  const originalFetch = globalThis.fetch
  const originalImport = NativeExecutor.prototype.import
  let releaseManifest
  const pendingManifest = new Promise((resolve) => { releaseManifest = resolve })
  const requests = []
  globalThis.fetch = async (input) => {
    const path = new URL(String(input)).pathname
    requests.push(path)
    if (path.endsWith('/manifest.json')) return pendingManifest
    return new Response('', {
      headers: { 'vhtml-scoped': '/mod', 'vhtml-version': 'v1' },
    })
  }
  NativeExecutor.prototype.import = async () => ({ default: () => {} })
  const manager = new ModuleContextManager()
  try {
    let finished = false
    const ready = manager.getModule('/mod').then((value) => { finished = true; return value })
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(requests.sort(), ['/mod/env.js', '/mod/manifest.json'])
    assert.equal(finished, true, 'slow manifest must not block normal env initialization')
    releaseManifest(new Response('', { status: 404 }))
    await ready
  } finally {
    releaseManifest(new Response('', { status: 404 }))
    manager.clear()
    globalThis.fetch = originalFetch
    NativeExecutor.prototype.import = originalImport
  }
})

test('closure is cycle-safe, deduplicated and capped', () => {
  const deps = Object.create(null)
  for (let i = 0; i < 250; i++) deps[`m${i}.js`] = [`m${i + 1}.js`]
  deps['m250.js'] = ['m0.js']
  const items = manifestClosure(deps, 'm0.js')
  assert.equal(items.length, MANIFEST_PRELOAD_LIMIT)
  assert.equal(items[0].name, 'm1.js')
  assert.equal(items.at(-1).name, `m${MANIFEST_PRELOAD_LIMIT}.js`)
  assert.equal(new Set(items.map((item) => item.name)).size, items.length)
  assert.deepEqual(manifestClosure({ 'a.js': ['b.js'], 'b.js': ['a.js'] }, 'a.js'), [
    { name: 'b.js', depth: 1 },
  ])
})
