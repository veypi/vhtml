/*
 * versioned_url.test.js — 缓存键版本化（vhtml-version）
 *
 * 挂载点回 vhtml-version → 同模块 GET 追加稳定的 ?__v=（内容在该版本内不变，
 * CDN/浏览器可长缓存）；版本未知（跨模块首次接触）在 `__v` 上带一次性随机值保证回源；
 * ref / lease.resource 等身份口径不带缓存键参数。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setupDom } from './harness.js'

setupDom()

const {
  ModuleResources,
  readModuleMeta,
  versionedHref,
  bootstrapHref,
  withinModule,
} = await import('../src/resource.js')
const { templateRef } = await import('../src/url.js')
const { TemplateLoader } = await import('../src/loader.js')
const { ModuleContextManager } = await import('../src/module.js')

const resourcesOf = (scoped, version = 'v1') =>
  new ModuleResources({
    scoped,
    origin: 'http://localhost',
    unsafe: false,
    version,
  })

test('versionedHref：同模块带本模块版本；跨模块带目标模块版本；无版本不动', () => {
  const r = resourcesOf('/modules/demo')
  assert.equal(
    versionedHref('http://localhost/modules/demo/page.html', r),
    'http://localhost/modules/demo/page.html?__v=v1'
  )
  assert.equal(
    versionedHref('http://localhost/modules/demo/page.html?a=1', r),
    'http://localhost/modules/demo/page.html?a=1&__v=v1'
  )
  assert.equal(
    versionedHref('http://localhost/modules/demo/page.html?__v=own', r),
    null
  )
  // 跨模块：只认目标模块的版本，带错模块的版本会让对方换号时键不变
  assert.equal(versionedHref('http://localhost/other/page.html', r), null)
  assert.equal(
    versionedHref('http://localhost/other/page.html', r, 'v9'),
    'http://localhost/other/page.html?__v=v9'
  )
  assert.equal(
    versionedHref('https://cdn.example.com/modules/demo/page.html', r, 'v9'),
    null
  )
  assert.equal(
    versionedHref(
      'http://localhost/modules/demo/page.html',
      resourcesOf('/modules/demo', '')
    ),
    null
  )
  assert.equal(withinModule(r, 'http://localhost/modules/demo/x'), true)
  assert.equal(withinModule(r, 'http://localhost/modules/demo2/x'), false)
})

test('bootstrapHref：同源在 __v 上追加一次性随机值（只用 __v 一个参数）；跨源与已有 __v 原样', () => {
  const a = bootstrapHref('http://localhost/modules/demo/env.js')
  const b = bootstrapHref('http://localhost/modules/demo/env.js')
  assert.match(a, /^http:\/\/localhost\/modules\/demo\/env\.js\?__v=\w+$/)
  assert.deepEqual([...new URL(a).searchParams.keys()], ['__v'])
  assert.deepEqual([...new URL(b).searchParams.keys()], ['__v'])
  assert.notEqual(a, b)
  assert.equal(
    bootstrapHref('https://cdn.example.com/x.js'),
    'https://cdn.example.com/x.js'
  )
  assert.equal(
    bootstrapHref('http://localhost/x.js?__v=keep'),
    'http://localhost/x.js?__v=keep'
  )
})

test('readModuleMeta：读 vhtml-version，非法值视为无版本', () => {
  const url = 'http://localhost/modules/demo/index.html'
  const read = (value) =>
    readModuleMeta(
      new Response('', {
        headers: {
          'vhtml-scoped': '/modules/demo',
          ...(value === undefined ? {} : { 'vhtml-version': value }),
        },
      }),
      url
    )
  assert.equal(read('1.2.3').version, '1.2.3')
  assert.equal(read(undefined).version, '')
  assert.equal(read('bad value!').version, '')
  assert.equal(read('x'.repeat(65)).version, '')
})

test('open：同模块 GET 带版本键；POST 与 lease.resource 保持干净 URL', async () => {
  const seen = []
  const r = new ModuleResources(
    {
      scoped: '/modules/demo',
      origin: 'http://localhost',
      unsafe: false,
      version: 'v1',
    },
    {
      fetch: async (url, init) => {
        seen.push({ href: String(url), method: init?.method || 'GET' })
        return new Response('ok')
      },
    }
  )
  const lease = await r.open('/api/list')
  assert.equal(seen[0].href, 'http://localhost/modules/demo/api/list?__v=v1')
  assert.equal(lease.resource.href, 'http://localhost/modules/demo/api/list')
  lease.release()
  await r.open('/api/list', { method: 'POST', body: 'x' })
  assert.equal(seen[1].href, 'http://localhost/modules/demo/api/list')
  assert.equal(seen[1].method, 'POST')
})

test('templateRef：缓存键参数不参与身份，应用自己的 query 保留', () => {
  assert.equal(
    templateRef(
      'http://localhost/pkg/page.html?__v=v1&v=1&kind=route'
    ),
    '/pkg/page?v=1&kind=route'
  )
  assert.equal(templateRef('http://localhost/pkg/page.html'), '/pkg/page')
  assert.equal(
    templateRef('https://cdn.example.com/pkg/page.html?__v=v1'),
    'https://cdn.example.com/pkg/page'
  )
})

test('模板装载：已知版本带 __v；跨模块首次接触带随机 __v，其后带目标模块版本', async () => {
  const manager = new ModuleContextManager(),
    loader = new TemplateLoader(manager)
  const original = globalThis.fetch
  const requests = []
  const scopedOf = (url) => '/' + url.pathname.split('/')[1]
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/manifest.json')) {
      return new Response('', { status: 404 })
    }
    requests.push({ href: url.href, cache: init?.cache })
    const headers = { 'vhtml-scoped': scopedOf(url), 'vhtml-version': 'v1' }
    if (url.pathname.endsWith('/env.js'))
      return new Response('', { status: 404, headers })
    return new Response('<body>ok</body>', { headers })
  }
  try {
    // 首次接触：无版本 → 干净 URL + no-cache（与旧行为一致）
    const first = await loader.fetchUI('/a/page.html')
    assert.equal(requests[0].href, 'http://localhost/a/page.html')
    assert.equal(requests[0].cache, 'no-cache')
    // 模块从响应头学到版本：env.js 与后续同模块模板都带版本键
    assert.equal(requests[1].href, 'http://localhost/a/env.js?__v=v1')
    await loader.fetchUI('./other.html', { $mod: first.mod })
    const same = requests.at(-1)
    assert.equal(same.href, 'http://localhost/a/other.html?__v=v1')
    assert.equal(same.cache, 'default')
    // 跨模块首次接触：对方版本未知 → 随机 __v + no-cache，回源后从响应头学到对方版本
    await loader.fetchUI('@/b/page.html', { $mod: first.mod })
    const cross = requests.find(
      (request) => new URL(request.href).pathname === '/b/page.html'
    )
    assert.match(cross.href, /^http:\/\/localhost\/b\/page\.html\?__v=\w+$/)
    assert.deepEqual([...new URL(cross.href).searchParams.keys()], ['__v'])
    assert.equal(cross.cache, 'no-cache')
    assert.equal(manager.moduleMetadata.get('/b').version, 'v1')
    // 目标模块已知后：带目标模块的版本，可长缓存
    await loader.fetchUI('@/b/second.html', { $mod: first.mod })
    const known = requests.find(
      (request) => new URL(request.href).pathname === '/b/second.html'
    )
    assert.equal(known.href, 'http://localhost/b/second.html?__v=v1')
    assert.equal(known.cache, 'default')
    // 目标模块失效待重建：记录的版本不可信 → 重新引导
    loader.clearScoped('/b')
    await loader.fetchUI('@/b/third.html', { $mod: first.mod })
    const stale = requests.find(
      (request) => new URL(request.href).pathname === '/b/third.html'
    )
    assert.match(stale.href, /^http:\/\/localhost\/b\/third\.html\?__v=\w+$/)
    assert.deepEqual([...new URL(stale.href).searchParams.keys()], ['__v'])
  } finally {
    loader.clear()
    globalThis.fetch = original
  }
})
