/*
 * versioned_url.test.js — 逐文件哈希缓存键（manifest.json hashes + ?__v=）
 *
 * embed 模块的 manifest.json 下发逐文件 sha1-12 hashes；registerModuleHashes 登记后，
 * versionedHref(href) 对同源命中最长前缀模块根且路径在 hashes 表内的请求拼 ?__v=<fileHash>。
 * 查不到 / 跨源 / 调用方已带 __v → 返回 null，调用方用裸 URL + no-cache。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setupDom } from './harness.js'

setupDom()

const {
  ModuleResources,
  readModuleMeta,
  registerModuleHashes,
  removeModuleHashes,
  versionedHref,
} = await import('../src/resource.js')
const { templateRef } = await import('../src/url.js')
const { TemplateLoader } = await import('../src/loader.js')
const { ModuleContextManager } = await import('../src/module.js')

const H_A = 'a1b2c3d4e5f6'
const H_B = '0123456789ab'
const H_ENV = 'ffeeddccbbaa'
const H_OTHER = '112233445566'
const H_PKG = 'ba9876543210'

test('versionedHref：命中模块 hashes 拼 ?__v=<fileHash>；未收录/跨源/已带 __v 返回 null', () => {
  registerModuleHashes('/modules/demo', {
    'page.html': H_A,
    'other.html': H_B,
    'bad.js': 'not-a-valid-hash',
  })
  try {
    assert.equal(
      versionedHref('http://localhost/modules/demo/page.html'),
      `http://localhost/modules/demo/page.html?__v=${H_A}`
    )
    assert.equal(
      versionedHref('http://localhost/modules/demo/page.html?a=1'),
      `http://localhost/modules/demo/page.html?a=1&__v=${H_A}`
    )
    // 未在 hashes 表内的文件、hash 格式非法的文件都返回 null
    assert.equal(versionedHref('http://localhost/modules/demo/unlisted.html'), null)
    assert.equal(versionedHref('http://localhost/modules/demo/bad.js'), null)
    // 调用方已显式带 __v → null（调用方用 versionedHref(u) || u 保留自己的 __v）
    assert.equal(versionedHref('http://localhost/modules/demo/page.html?__v=own'), null)
    // 跨源不加参数
    assert.equal(versionedHref('https://cdn.example.com/modules/demo/page.html'), null)
    // 相邻前缀目录不能算命中 /modules/demo 模块根
    assert.equal(versionedHref('http://localhost/modules/demo2/page.html'), null)
  } finally {
    removeModuleHashes('/modules/demo')
  }
  assert.equal(versionedHref('http://localhost/modules/demo/page.html'), null)
})

test('versionedHref：跨模块按最长前缀根匹配，相对路径各自取本模块 hashes', () => {
  registerModuleHashes('', { 'root.js': H_A, 'pkg/shared.js': H_B })
  registerModuleHashes('/pkg', { 'env.js': H_ENV, 'page.html': H_PKG })
  try {
    // 根模块命中
    assert.equal(
      versionedHref('http://localhost/root.js'),
      `http://localhost/root.js?__v=${H_A}`
    )
    // /pkg 更长前缀根优先：rel = env.js 在 /pkg 的 hashes 中
    assert.equal(
      versionedHref('http://localhost/pkg/env.js'),
      `http://localhost/pkg/env.js?__v=${H_ENV}`
    )
    assert.equal(
      versionedHref('http://localhost/pkg/page.html'),
      `http://localhost/pkg/page.html?__v=${H_PKG}`
    )
    // /pkg 根内但不在 /pkg hashes 里的路径返回 null（不回退到父根 hashes）
    assert.equal(versionedHref('http://localhost/pkg/root.js'), null)
  } finally {
    removeModuleHashes()
  }
})

test('原生 ESM 入口固定裸 URL：importModule 与 NativeExecutor.import 不经 versionedHref', async () => {
  const { readFileSync } = await import('node:fs')
  const importsSrc = readFileSync(new URL('../src/imports.js', import.meta.url), 'utf8')
  const nativeSrc = readFileSync(new URL('../src/execution/native.js', import.meta.url), 'utf8')
  const importModuleFn = importsSrc.split('export function importModule(')[1].split('\nexport ')[0]
  const nativeImportFn = nativeSrc.split('  import(source) {')[1].split('\n  async ')[0]
  assert.ok(importModuleFn.includes('return importNative(url.href)'))
  assert.ok(!importModuleFn.includes('versionedHref'))
  assert.ok(nativeImportFn.includes('return importNative(this.resources.resolve(source).href)'))
  assert.ok(!nativeImportFn.includes('versionedHref'))
})

test('readModuleMeta：只读 scoped/unsafe，不再读取或暴露 vhtml-version / meta.version', () => {
  const url = 'http://localhost/modules/demo/index.html'
  const res = new Response('', {
    headers: { 'vhtml-scoped': '/modules/demo', 'vhtml-version': 'legacy-version' },
  })
  const meta = readModuleMeta(res, url)
  assert.equal(meta.scoped, '/modules/demo')
  assert.equal(meta.unsafe, false)
  assert.equal(meta.version, undefined)
  assert.throws(
    () => readModuleMeta(new Response('', { headers: { 'vhtml-unsafe': '1' } }), url),
    /unsafe module requires/
  )
  const r = new ModuleResources({ scoped: '/modules/demo', origin: 'http://localhost', unsafe: false, version: 'legacy' })
  assert.equal(r.meta.version, undefined)
})

test('open：GET/HEAD 命中 hashes 带 __v 且不覆盖 init.cache；POST 与 lease.resource 保持裸 URL', async () => {
  registerModuleHashes('/modules/demo', { 'api/list': H_A })
  const seen = []
  const r = new ModuleResources(
    { scoped: '/modules/demo', origin: 'http://localhost', unsafe: false },
    {
      fetch: async (url, init) => {
        seen.push({ href: String(url), method: init?.method || 'GET', cache: init?.cache })
        return new Response('ok')
      },
    }
  )
  try {
    const lease = await r.open('/api/list')
    assert.equal(seen[0].href, `http://localhost/modules/demo/api/list?__v=${H_A}`)
    assert.equal(seen[0].cache, undefined)
    assert.equal(lease.resource.href, 'http://localhost/modules/demo/api/list')
    lease.release()
    await r.open('/api/list', { method: 'POST', body: 'x' })
    assert.equal(seen[1].href, 'http://localhost/modules/demo/api/list')
    assert.equal(seen[1].method, 'POST')
    await r.open('/api/list', { cache: 'no-store' })
    assert.equal(seen[2].cache, 'no-store')
  } finally {
    removeModuleHashes('/modules/demo')
  }
})

test('templateRef：缓存键参数不参与身份，应用自己的 query 保留', () => {
  assert.equal(
    templateRef('http://localhost/pkg/page.html?__v=' + H_A + '&v=1&kind=route'),
    '/pkg/page?v=1&kind=route'
  )
  assert.equal(templateRef('http://localhost/pkg/page.html'), '/pkg/page')
  assert.equal(
    templateRef('https://cdn.example.com/pkg/page.html?__v=' + H_A),
    'https://cdn.example.com/pkg/page'
  )
})

test('模板装载：hash 表内带文件 __v + default；未收录裸 URL + no-cache（无随机 __v）；env 探测裸 URL', async () => {
  const manager = new ModuleContextManager(),
    loader = new TemplateLoader(manager)
  const original = globalThis.fetch
  const requests = []
  const scopedOf = (url) => (url.pathname.startsWith('/b/') ? '/b' : '/a')
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname === '/a/manifest.json') {
      return new Response(JSON.stringify({
        schema: 1,
        hashes: { 'page.html': H_A, 'other.html': H_OTHER, 'env.js': H_ENV },
      }), { headers: { 'content-type': 'application/json' } })
    }
    if (url.pathname.endsWith('/manifest.json')) return new Response('', { status: 404 })
    requests.push({ href: url.href, cache: init?.cache })
    const headers = { 'vhtml-scoped': scopedOf(url) }
    if (url.pathname.endsWith('/env.js')) return new Response('', { status: 404, headers })
    return new Response('<body>ok</body>', { headers })
  }
  try {
    // 先让 /a 的 manifest 就位（模拟模块初始化已完成 manifest 注册的正常路径）
    await manager.manifests.load('/a')

    // /a 通过 loader 已知元信息 + hash 已注册：env 存在性检查走 resources.open，带文件 hash
    const first = await loader.fetchUI('/a/page.html')
    const aPage = requests.find((r) => new URL(r.href).pathname === '/a/page.html')
    assert.equal(aPage.href, `http://localhost/a/page.html?__v=${H_A}`)
    assert.equal(aPage.cache, 'default')

    const envCheck = requests.find((r) => new URL(r.href).pathname === '/a/env.js')
    assert.equal(envCheck.href, `http://localhost/a/env.js?__v=${H_ENV}`)

    // getModule 元信息未知（无 loader metadata 直接取新模块 /b）：保留裸 URL + no-cache 探测，不带随机 __v
    await manager.getModule('/b')
    const probe = requests.find(
      (r) => new URL(r.href).pathname === '/b/env.js' && !new URL(r.href).search
    )
    assert.ok(probe, 'expected bare env.js probe: ' + JSON.stringify(requests))
    assert.equal(probe.cache, 'no-cache')

    // 未收录在 hashes 的同模块路径：裸 URL + no-cache
    await loader.fetchUI('./unlisted.html', { $mod: first.mod })
    const unlisted = requests.find((r) => new URL(r.href).pathname === '/a/unlisted.html')
    assert.equal(unlisted.href, 'http://localhost/a/unlisted.html')
    assert.equal(unlisted.cache, 'no-cache')

  // 另一模块 /b（无 manifest hashes）：裸 URL + no-cache，绝不带随机 __v
    await loader.fetchUI('@/b/page.html', { $mod: first.mod })
    const cross = requests.find((r) => new URL(r.href).pathname === '/b/page.html')
    assert.equal(cross.href, 'http://localhost/b/page.html')
    assert.equal(cross.cache, 'no-cache')

    // clearScoped 移除注册表 hashes：/a 再次请求回到裸 URL；manifests.load 重载后恢复带 hash
    loader.clearScoped('/a')
    removeModuleHashes('/a')
    assert.equal(versionedHref('http://localhost/a/other.html'), null)
    await manager.manifests.load('/a')
    assert.equal(
      versionedHref('http://localhost/a/other.html'),
      `http://localhost/a/other.html?__v=${H_OTHER}`
    )
  } finally {
    loader.clear()
    removeModuleHashes()
    globalThis.fetch = original
  }
})
