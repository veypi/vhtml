/*
 * router.test.js — v0.10.2 路由语义回归（导航级 happy-dom 挂载测试）
 *
 * 覆盖 todo 回归重点：快速连续导航、不同 layout 间返回、缓存页跨 layout
 * 跳转、query-only 快速路径、dropPage、memory history（OS 多窗口形态）、
 * 页缓存 LRU 上限、导航前缀三层语义（跨模块导航）。
 *
 * RouterView 经 <vrouter history="memory"> 挂载（renderer mountRouter →
 * $router.mountView），测试经 instanceOf(vr).runtime.$sys.$router 直取视图。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadSrc, flush } from './harness.js'

const VHTML = await loadSrc()
const { instanceOf } = await import('../src/component-instance.js')
const { setRouterRoutesSource } = await import('../src/router.js')

// ---- fetch 打桩：页面与 layout 组件 ----
const fakeHeaders = new Headers()
const page = (cls, setup) => `<!DOCTYPE html><html><head><title>t</title></head><body><div class="${cls}">${cls}</div></body>
<script setup>
${setup || ''}
</script></html>`
const TEMPLATES = {
  '/pg/a.html': page('pg-a', `window.__c.a = (window.__c.a || 0) + 1`),
  '/pg/b.html': page('pg-b', `window.__c.b = (window.__c.b || 0) + 1`),
  '/pg/x.html': page('pg-x', `window.__c.x = (window.__c.x || 0) + 1`),
  '/pg/y.html': page('pg-y', `window.__c.y = (window.__c.y || 0) + 1`),
  '/pg/z.html': page('pg-z', `window.__c.z = (window.__c.z || 0) + 1`),
  '/pg/parallel.html': page('pg-parallel', `window.__c.parallelPage = (window.__c.parallelPage || 0) + 1`),
  '/layout/parallel.html': `<!DOCTYPE html><html><head><title>Parallel</title></head><body><div class="lay"><div data-vrouter-outlet></div></div></body>
<script setup>
window.__c.parallelLayout = (window.__c.parallelLayout || 0) + 1
</script></html>`,
  '/layout/default.html': `<!DOCTYPE html><html><head><title>L</title></head><body><div class="lay"><span class="lay-t">L1</span><div data-vrouter-outlet></div></div></body>
<script setup>
window.__c.lay1 = (window.__c.lay1 || 0) + 1
</script></html>`,
  '/layout/alt.html': `<!DOCTYPE html><html><head><title>L2</title></head><body><div class="lay-alt"><div data-vrouter-outlet></div></div></body></html>`,
}
const realFetch = globalThis.fetch
const stubFetch = async (url) => {
  const u = new URL(String(url), 'http://localhost').pathname
  if (window.__fetchLog) window.__fetchLog.push(u)
  window.__fetchSignal?.(u)
  if (u === '/pg/slow.html' || u === '/pg/blocked-slow.html') {
    if (window.__fetchGates?.has(u)) await window.__fetchGates.get(u)
    else await new Promise((r) => setTimeout(r, 80))   // 慢页面：导航竞态窗口
    return { ok: true, status: 200, headers: fakeHeaders, text: async () => page('pg-slow') }
  }
  if (window.__fetchGates?.has(u)) await window.__fetchGates.get(u)
  for (const [key, html] of Object.entries(TEMPLATES)) {
    if (u.endsWith(key)) return { ok: true, status: 200, headers: fakeHeaders, text: async () => html }
  }
  return realFetch ? realFetch(url) : { ok: false, status: 404, headers: fakeHeaders, text: async () => '' }
}
globalThis.fetch = stubFetch
window.fetch = stubFetch

const ROUTES = [
  { path: '/a', component: '/pg/a' },
  { path: '/b', component: '/pg/b' },
  { path: '/slow', component: '/pg/slow' },
  { path: '/x', component: '/pg/x', layout: 'default' },
  { path: '/y', component: '/pg/y', layout: 'default' },
  { path: '/z', component: '/pg/z', layout: 'alt' },
]

async function createRouter(initial = '/a', routes = ROUTES, beforeEnter = null, extra = {}) {
  window.__c = {}
  const host = document.createElement('div')
  const vr = document.createElement('vrouter')
  vr.setAttribute('history', 'memory')
  vr.setAttribute('initial', initial)
  // extra.attrs → vrouter 元素属性（如 prefix）；其余键 → 路由模块字段（如 path_prefix）
  const { attrs, ...sourceExtra } = extra
  for (const [key, value] of Object.entries(attrs || {})) vr.setAttribute(key, String(value))
  host.appendChild(vr)
  setRouterRoutesSource(vr, { routes, ...(beforeEnter ? { beforeEnter } : {}), ...sourceExtra })
  document.body.appendChild(host)
  const app = new VHTML({ target: host, data: {} })
  await app.ready
  await flush()
  const view = instanceOf(vr)?.runtime?.$sys?.$router
  assert.ok(view && typeof view.push === 'function', 'router view mounted')
  return { app, host, vr, view }
}

test('route prefetch warms page and layout templates without running setup', async () => {
  const { app, view } = await createRouter('/a')
  window.__fetchLog = []
  const matched = view.matchTo('/y')
  view.prefetch(matched)
  view.prefetch(matched)
  await flush(20)
  assert.equal(window.__fetchLog.filter((p) => p === '/pg/y.html').length, 1)
  assert.equal(
    window.__fetchLog.filter((p) => p === '/layout/default.html').length,
    1
  )
  assert.equal(window.__c.y, undefined, 'page setup must not run')
  assert.equal(window.__c.lay1, undefined, 'layout setup must not run')
  await view.push('/y')
  await flush()
  assert.equal(window.__c.y, 1)
  assert.equal(window.__c.lay1, 1)
  window.__fetchLog = null
  app.destroy()
})

test('initial navigation prepares page and layout concurrently without changing setup order', { timeout: 2000 }, async () => {
  let releaseLayout
  let releasePage
  let markLayoutStarted
  let markPageStarted
  const layoutStarted = new Promise((resolve) => { markLayoutStarted = resolve })
  const pageStarted = new Promise((resolve) => { markPageStarted = resolve })
  const layoutGate = new Promise((resolve) => { releaseLayout = resolve })
  const pageGate = new Promise((resolve) => { releasePage = resolve })
  window.__c = {}
  window.__fetchLog = []
  window.__fetchSignal = (u) => {
    if (u === '/layout/parallel.html') markLayoutStarted()
    if (u === '/pg/parallel.html') markPageStarted()
  }
  window.__fetchGates = new Map([
    ['/layout/parallel.html', layoutGate],
    ['/pg/parallel.html', pageGate],
  ])
  const host = document.createElement('div')
  const vr = document.createElement('vrouter')
  vr.setAttribute('history', 'memory')
  vr.setAttribute('initial', '/x')
  host.appendChild(vr)
  setRouterRoutesSource(vr, {
    routes: [{ path: '/x', component: '/pg/parallel', layout: 'parallel' }],
  })
  document.body.appendChild(host)
  const app = new VHTML({ target: host, data: {} })
  try {
    await Promise.all([layoutStarted, pageStarted])
    assert.ok(window.__fetchLog.includes('/layout/parallel.html'), 'layout load starts')
    assert.ok(window.__fetchLog.includes('/pg/parallel.html'), 'page load starts before layout completes')

    releasePage()
    await flush()
    assert.equal(window.__c.parallelLayout, undefined, 'layout is still waiting for its template')
    assert.equal(window.__c.parallelPage, undefined, 'ready page setup still waits for layout')

    releaseLayout()
    await app.ready
    await flush()
    assert.equal(window.__c.parallelLayout, 1)
    assert.equal(window.__c.parallelPage, 1)
    assert.ok(host.querySelector('.lay .pg-parallel'))
  } finally {
    releaseLayout()
    releasePage()
    window.__fetchGates = null
    window.__fetchSignal = null
    window.__fetchLog = null
    app.destroy()
  }
})

test('vrouter transition=fade wraps commit and reduced motion bypasses it', async () => {
  const originalTransition = document.startViewTransition
  const originalMatchMedia = window.matchMedia
  let calls = 0
  document.startViewTransition = (commit) => {
    calls++
    commit()
    return { finished: Promise.resolve() }
  }
  window.matchMedia = () => ({ matches: false })
  const { app, host, view } = await createRouter('/a', ROUTES, null, {
    attrs: { transition: 'fade' },
  })
  await view.push('/b')
  await flush()
  assert.equal(calls, 2, 'initial mount and push both use native transition')
  assert.ok(host.querySelector('.pg-b'))
  window.matchMedia = () => ({ matches: true })
  await view.push('/a')
  await flush()
  assert.equal(calls, 2, 'reduced motion must use direct commit')
  document.startViewTransition = originalTransition
  window.matchMedia = originalMatchMedia
  app.destroy()
})

test('basic mount and push: page content swaps, current updates', async () => {
  const { app, host, view } = await createRouter('/a')
  assert.ok(host.querySelector('.pg-a'), 'initial page mounted')
  assert.equal(view.current.fullPath, '/a')

  await view.push('/b')
  await flush()
  assert.ok(host.querySelector('.pg-b'), 'page b mounted')
  const aRoot = host.querySelector('.pg-a')?.closest('[vsrc]')
  assert.ok(aRoot, 'page a kept in DOM (parked cache)')
  assert.ok(aRoot.hasAttribute('inert'), 'page a parked: inert')
  assert.ok(
    aRoot.style.contentVisibility === 'hidden' || aRoot.style.display === 'none',
    'page a parked: content-visibility:hidden (or display:none fallback)'
  )
  assert.equal(view.current.fullPath, '/b')
  assert.equal(view.activePage.htmlPath, '/pg/b.html')
  app.destroy()
})

test('uncached old page is destroyed deterministically (no parked leak)', async () => {
  const routes = [
    { path: '/a', component: '/pg/a' },
    { path: '/b', component: '/pg/b' },
    { path: '/once', component: '/pg/x', cacheKey: false },
  ]
  const { app, host, view } = await createRouter('/a', routes)
  await view.push('/once')
  await flush()
  assert.ok(host.querySelector('.pg-x'), 'uncached page active')
  await view.push('/b')
  await flush()
  assert.ok(host.querySelector('.pg-b'), 'next page active')
  assert.ok(!host.querySelector('.pg-x'), 'uncached old page removed, not parked')
  app.destroy()
})

test('page cache: same path navigation reuses instance (no setup re-run)', async () => {
  const { app, host, view } = await createRouter('/a')
  assert.equal(window.__c.a, 1, 'initial setup ran once')
  await view.push('/b')
  await view.push('/a')
  await flush()
  assert.equal(window.__c.a, 1, 'cached page reused, setup not re-run')
  assert.ok(host.querySelector('.pg-a'), 'cached page re-attached')
  const keys = view.cachedPages().map((p) => p.key)
  assert.deepEqual([...keys].sort(), ['/a', '/b'], 'both pages cached')
  app.destroy()
})

test('shared layout: same-layout navigation keeps layout DOM identity', async () => {
  const { app, host, view } = await createRouter('/x')
  await flush()
  assert.ok(host.querySelector('.lay'), 'layout mounted')
  assert.equal(window.__c.lay1, 1, 'layout setup ran once')
  const layoutDom = host.querySelector('.lay')

  await view.push('/y')
  await flush()
  assert.strictEqual(host.querySelector('.lay'), layoutDom, 'layout DOM identity preserved')
  assert.equal(window.__c.lay1, 1, 'layout not remounted')
  assert.ok(host.querySelector('.pg-y'), 'content y inside layout outlet')
  const outlet = layoutDom.querySelector('[data-vrouter-outlet]')
  const xRoot = host.querySelector('.pg-x')?.closest('[vsrc]')
  assert.ok(xRoot, 'old content kept in DOM')
  assert.ok(outlet.contains(xRoot), 'old content parked in place inside outlet')
  assert.equal(xRoot.hasAttribute('inert'), true, 'old content is parked')
  assert.ok(outlet.contains(host.querySelector('.pg-y')), 'y lives in the outlet')
  app.destroy()
})

test('cached route parking stays in place without connected moveBefore', async () => {
  const { app, host, vr, view } = await createRouter('/x')
  const xRoot = host.querySelector('.pg-x')?.closest('[vsrc]')
  const outlet = host.querySelector('[data-vrouter-outlet]')
  assert.ok(xRoot && outlet)

  let moves = 0
  const trackMoves = (parent) => {
    parent.moveBefore = function (node, ref) {
      moves++
      this.insertBefore(node, ref)
    }
  }
  trackMoves(vr)
  trackMoves(outlet)

  await view.push('/y')
  await flush()
  assert.strictEqual(xRoot.parentNode, outlet, 'x parked in its original outlet')
  await view.push('/x')
  await flush()
  assert.strictEqual(
    host.querySelector('.pg-x')?.closest('[vsrc]'),
    xRoot,
    'cached x restored with the same DOM'
  )
  assert.equal(moves, 0, 'route parking and restoration never move a connected page')
  app.destroy()
})

test('parked page hides its own box so it cannot cover the active page', async () => {
  const { app, host, view } = await createRouter('/x')
  const xRoot = host.querySelector('.pg-x')?.closest('[vsrc]')
  assert.ok(xRoot)
  await view.push('/y')
  await flush()
  // content-visibility:hidden 只隐藏子树内容，元素自身背景/边框仍绘制；
  // 停放页 absolute 压过 static 活动页 → 必须连自身盒子也隐藏（白屏回归）。
  const cvSupported =
    typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('content-visibility', 'hidden')
  if (cvSupported) {
    assert.equal(xRoot.style.contentVisibility, 'hidden', 'subtree parked')
    assert.equal(xRoot.style.position, 'absolute', 'parked out of flow')
    assert.equal(xRoot.style.visibility, 'hidden', 'own background must not paint over the active page')
  } else {
    // happy-dom 不支持 content-visibility → 回退 display:none，整盒不绘制，天然安全
    assert.equal(xRoot.style.display, 'none', 'fallback hides the whole box')
  }
  await view.push('/x')
  await flush()
  assert.equal(xRoot.style.visibility, '', 'visibility restored on reactivation')
  assert.equal(xRoot.style.contentVisibility, '', 'content-visibility restored')
  assert.equal(xRoot.style.position, '', 'position restored')
  assert.equal(xRoot.hasAttribute('inert'), false, 'inert cleared')
  app.destroy()
})

test('cached page round-trip keeps exactly one active page', async () => {
  const { app, host, view } = await createRouter('/x')
  const activeCount = () =>
    [...host.querySelectorAll('[vsrc]')].filter((el) => el.closest('vrouter') && !el.hasAttribute('inert')).length
  for (let i = 0; i < 3; i++) {
    await view.push('/y')
    await flush()
    assert.equal(activeCount(), 1, `exactly one active page after entering y (round ${i})`)
    await view.push('/x')
    await flush()
    assert.equal(activeCount(), 1, `exactly one active page after returning x (round ${i})`)
  }
  app.destroy()
})

test('layout switch and back: both layout and page identities preserved', async () => {
  const { app, host, view } = await createRouter('/x')
  await flush()
  const layoutDom = host.querySelector('.lay')
  const xDom = host.querySelector('.pg-x')

  await view.push('/z')
  await flush()
  assert.ok(host.querySelector('.lay-alt'), 'alt layout mounted')
  assert.ok(
    layoutDom.closest('[inert]'),
    'default layout parked in DOM (cached, hidden)'
  )

  await view.push('/x')
  await flush()
  assert.strictEqual(host.querySelector('.lay'), layoutDom, 'default layout restored from cache (same DOM)')
  assert.strictEqual(host.querySelector('.pg-x'), xDom, 'page x restored from cache (same DOM)')
  assert.ok(layoutDom.contains(xDom), 'cached content re-attached into outlet')
  app.destroy()
})

test('setHash normalizes hash, preserves query and clears without remounting', async () => {
  const { app, view } = await createRouter('/a?keep=1')
  const aPage = view.activePage
  const pageRouter = view.activePage.instance.runtime.$sys.$router
  assert.equal(typeof pageRouter.setHash, 'function', 'component $router exposes setHash')

  await pageRouter.setHash('download')
  await flush()
  assert.equal(view.activePage, aPage, 'same page instance')
  assert.equal(window.__c.a, 1, 'setup not re-run')
  assert.equal(view.current.hash, '#download')
  assert.equal(view.current.fullPath, '/a?keep=1#download')

  await pageRouter.setHash('#next')
  await flush()
  assert.equal(view.current.hash, '#next')
  assert.equal(view.current.fullPath, '/a?keep=1#next')

  await pageRouter.setHash('')
  await flush()
  assert.equal(view.current.hash, '')
  assert.equal(view.current.fullPath, '/a?keep=1', 'empty hash removes # from fullPath')
  app.destroy()
})

test('setHash silent syncs URL and current without navigation guards or remount', async () => {
  let guardCalls = 0
  const routes = [...ROUTES]
  const { app, view } = await createRouter('/a', routes, (to, from, next) => {
    guardCalls++
    next()
  })
  await flush()
  guardCalls = 0
  const aPage = view.activePage
  const pageRouter = view.activePage.instance.runtime.$sys.$router
  let notified = 0
  const off = view.onChange(() => { notified++ })
  try {
    pageRouter.setHash('sec-a', { silent: true })
    await flush()
    assert.equal(view.activePage, aPage, 'silent hash sync keeps page instance')
    assert.equal(window.__c.a, 1, 'setup not re-run')
    assert.equal(view.current.hash, '#sec-a')
    assert.equal(view.current.fullPath, '/a#sec-a')
    assert.equal(guardCalls, 0, 'silent hash sync skips guards')
    assert.equal(notified, 1, 'silent sync notifies current subscribers once')

    pageRouter.setHash('sec-b', { silent: true, mode: 'push' })
    await flush()
    assert.equal(view.current.hash, '#sec-b')
    assert.equal(view.current.fullPath, '/a#sec-b')
    assert.equal(guardCalls, 0)
  } finally {
    off()
    app.destroy()
  }
})

test('setLocation updates query, params and hash in one navigation and supports silent', async () => {
  const routes = [
    { path: '/item/:item_id', component: '/pg/x', cacheKey: 'item' },
  ]
  let guardCalls = 0
  const { app, view } = await createRouter('/item/1?tab=a#old', routes, (to, from, next) => {
    guardCalls++
    next()
  })
  await flush()
  const aPage = view.activePage
  const pageRouter = view.activePage.instance.runtime.$sys.$router
  assert.equal(typeof pageRouter.setLocation, 'function', 'component $router exposes setLocation')
  guardCalls = 0
  let notified = 0
  const off = view.onChange(() => { notified++ })
  try {
    await pageRouter.setLocation({ params: { item_id: '2' }, query: { tab: 'b' }, hash: 'sec' })
    await flush()
    assert.equal(view.activePage, aPage, 'shared cacheKey keeps page instance')
    assert.equal(view.current.path, '/item/2')
    assert.equal(view.current.params.item_id, '2')
    assert.equal(view.current.query.tab, 'b')
    assert.equal(view.current.hash, '#sec')
    assert.equal(view.current.fullPath, '/item/2?tab=b#sec')
    assert.equal(guardCalls, 1, 'combined patch runs guards once')
    assert.equal(notified, 1, 'combined patch commits once')

    // 未传的 hash 保持不变；query null 删除键
    await pageRouter.setLocation({ query: { tab: null, page: '3' } })
    await flush()
    assert.equal(view.current.fullPath, '/item/2?page=3#sec')

    guardCalls = 0
    pageRouter.setLocation({ params: { item_id: '3' }, query: { page: '4' }, hash: 'next' }, { silent: true })
    await flush()
    assert.equal(view.current.path, '/item/3')
    assert.equal(view.current.query.page, '4')
    assert.equal(view.current.hash, '#next')
    assert.equal(view.current.fullPath, '/item/3?page=4#next')
    assert.equal(guardCalls, 0, 'silent skips guards')

    // 相同目标幂等：不产生额外导航
    notified = 0
    await pageRouter.setLocation({ params: { item_id: '3' }, query: { page: '4' }, hash: 'next' })
    await flush()
    assert.equal(guardCalls, 0)
    assert.equal(notified, 0)
  } finally {
    off()
    app.destroy()
  }
})

test('query-only fast path: no remount, current.query updates', async () => {
  const { app, host, view } = await createRouter('/a')
  const aPage = view.activePage
  await view.push('/a?foo=1')
  await flush()
  assert.strictEqual(view.activePage, aPage, 'same page instance')
  assert.equal(window.__c.a, 1, 'no setup re-run')
  assert.equal(view.current.query.foo, '1', 'query synced')
  app.destroy()
})

test('rapid navigation: slow page superseded, final state clean', async () => {
  const { app, host, view } = await createRouter('/a')
  const p1 = view.push('/slow')   // 不 await：fetch 延迟 80ms，进入 resolving
  await view.push('/b')           // 更新导航，作废旧令牌
  await p1.catch(() => {})
  await flush(200)
  assert.ok(host.querySelector('.pg-b'), 'final page b active')
  assert.ok(!host.querySelector('.pg-slow'), 'superseded slow page not half-attached')
  assert.equal(view.current.fullPath, '/b', 'url committed to final target')
  assert.equal(view.activePage.htmlPath, '/pg/b.html')
  app.destroy()
})

test('dropPage: cached page removed; active page drop remounts', async () => {
  const { app, host, view } = await createRouter('/a')
  await view.push('/b')
  await flush()
  assert.equal(view.dropPage('/a'), true, 'cached page dropped')
  assert.ok(!view.cachedPages().some((p) => p.key === '/a'), 'gone from cache list')

  await view.push('/a')
  await flush()
  assert.equal(window.__c.a, 2, 'dropped page remounts fresh')

  assert.equal(view.dropPage('/a'), true, 'active page dropped')
  await flush(200)
  assert.ok(host.querySelector('.pg-a'), 'active page remounted after drop')
  assert.equal(window.__c.a, 3, 'remounted fresh')
  assert.equal(view.activePage.htmlPath, '/pg/a.html')
  app.destroy()
})

test('memory history: back/forward walk cached pages', async () => {
  const { app, host, view } = await createRouter('/a')
  await view.push('/b')
  await view.push('/x')
  await flush()
  await view.back()
  await flush()
  assert.ok(host.querySelector('.pg-b'), 'back lands on b')
  assert.equal(view.current.fullPath, '/b')
  await view.forward()
  await flush()
  assert.ok(host.querySelector('.pg-x'), 'forward returns to x')
  app.destroy()
})

test('back(fallback): 没有上一级时落到 fallback（默认 /），有上一级时正常回退', async () => {
  const HOME = [{ path: '/', component: '/pg/a' }, ...ROUTES]
  const { app, host, view } = await createRouter('/a', HOME)
  // 栈底：没有上一级 → 落到默认 fallback /
  assert.equal(view.canGoBack(), false, '栈底没有上一级')
  await view.back()
  await flush()
  assert.equal(view.current.path, '/', '无上一级 → 默认 fallback /')
  assert.equal(view.canGoBack(), false, 'fallback 走 replace，不产生新层级')
  // 有上一级：正常回退，fallback 不参与
  await view.push('/b')
  await flush()
  assert.equal(view.canGoBack(), true, 'push 后有上一级')
  await view.back('/never')
  await flush()
  assert.equal(view.current.path, '/', '有上一级 → 正常回退到上一跳')
  // 自定义 fallback
  await view.back('/b')
  await flush()
  assert.equal(view.current.path, '/b', '自定义 fallback 为无上一级时的落点')
  // fallback = null 保持旧语义（没得回就什么都不做）
  await view.back(null)
  await flush()
  assert.equal(view.current.path, '/b', 'null fallback = 旧语义 no-op')
  assert.ok(host.querySelector('.pg-b'), '页面未被误切换')
  app.destroy()
})

test('browser history: canGoBack() 读条目自带的 vhtml 层级（__vhtmlDepth）', async () => {
  const { getBrowserHistory } = await import('../src/router/history.js')
  const h = getBrowserHistory()
  // 外部/初始条目（浏览器自己产生的）= 非 vhtml 导航，没有应用内上一级
  window.history.replaceState({}, '', '/x')
  assert.equal(h.canGoBack(), false, '初始条目无处可回')
  h.push('/x1')
  assert.equal(h.canGoBack(), true, 'push 一层后有上一级')
  h.push('/x2')
  h.replace('/x2r')
  assert.equal(h.canGoBack(), true, 'replace 不改层级')
  assert.equal(window.history.state.__vhtmlDepth, 2, '层级写在条目 state 上')
  // 层级跟条目走：落到没有该字段的条目（后退到外站/直达）就无处可回
  window.history.replaceState({}, '', '/x3')
  assert.equal(h.canGoBack(), false)
})

test('page cache LRU: capped at 8, oldest evicted', async () => {
  const routes = []
  for (let i = 1; i <= 10; i++) {
    routes.push({ path: `/p${i}`, component: `/pg/p${i}`, cacheKey: `p${i}` })
    TEMPLATES[`/pg/p${i}.html`] = page(`pg-p${i}`)
  }
  const { app, host, view } = await createRouter('/p1', routes)
  for (let i = 2; i <= 10; i++) {
    await view.push(`/p${i}`)
    await flush()
  }
  const keys = view.cachedPages().map((p) => p.key).sort()
  assert.equal(keys.length, 8, 'cache capped at 8')
  assert.ok(!keys.includes('p1'), 'oldest evicted')
  assert.ok(!keys.includes('p2'), 'second oldest evicted')
  assert.ok(keys.includes('p10'), 'newest kept')
  assert.ok(host.querySelector('.pg-p10'), 'active page visible')
  app.destroy()
})

// ---- 路由参数（v0.10.2 回归：staging 写入目标快照，终止回滚） ----

const PARAM_ROUTES = [
  {
    path: '/a',
    component: '/pg/a',
    children: [
      {
        path: '/:agent_id',
        component: '/pg/u',
        children: [
          { path: '/chat', component: '/pg/chat', cacheKey: 'core' },
        ],
      },
    ],
  },
  { path: '/slow/:uid', component: '/pg/slow' },
]

function guardAfterFirst() {
  let n = 0
  return () => { n += 1; return n > 1 ? false : true }
}

test('route params: setup reads target params on first build, child inherits', async () => {
  TEMPLATES['/pg/u.html'] = page('pg-u', `window.__u = $router.params.agent_id || 'NONE'`)
  TEMPLATES['/pg/chat.html'] = page('pg-chat', `window.__chat = $router.params.agent_id || 'NONE'`)
  const { app, view } = await createRouter('/a/d735d979260540bdb4aeba051058b4ac', PARAM_ROUTES)
  await flush()
  assert.equal(window.__u, 'd735d979260540bdb4aeba051058b4ac', 'page setup reads params on first build')
  assert.equal(view.current.params.agent_id, 'd735d979260540bdb4aeba051058b4ac', 'current params committed')
  await view.push('/a/d735d979260540bdb4aeba051058b4ac/chat')
  await flush()
  assert.equal(window.__chat, 'd735d979260540bdb4aeba051058b4ac', 'child route inherits parent param')
  assert.equal(view.current.params.agent_id, 'd735d979260540bdb4aeba051058b4ac')
  app.destroy()
})

test('blocked navigation rolls back to last committed snapshot', async () => {
  const { app, view } = await createRouter('/a', PARAM_ROUTES, guardAfterFirst())
  await flush()
  assert.equal(view.current.fullPath, '/a')
  await view.push('/a/xyz')
  await flush()
  assert.equal(view.current.fullPath, '/a', 'current rolled back to committed path')
  assert.equal(Object.keys(view.current.params).length, 0, 'no staged params leaked')
  app.destroy()
})

test('superseded slow navigation does not leak staged params', async () => {
  const { app, view } = await createRouter('/a', PARAM_ROUTES)
  await flush()
  const p1 = view.push('/slow/abc')   // 80ms 慢：staging 已写入 /slow/abc 中间态
  await view.push('/a/xyz')            // 作废 p1 并覆盖中间态
  await p1.catch(() => {})
  await flush(200)
  assert.equal(view.current.fullPath, '/a/xyz', 'final navigation committed')
  assert.equal(view.current.params.uid, undefined, 'superseded params not leaked')
  assert.equal(view.current.params.agent_id, 'xyz', 'committed params intact')
  app.destroy()
})

test('superseded then blocked: rolls back to last commit, not staged middle state', { timeout: 2000 }, async () => {
  // p1 确定仍在途时，p2 进入并被 beforeEnter 阻断；回滚目标必须是最近
  // commit（/a），而不是 p1 残留的 staging 中间态，不依赖墙钟延时。
  const routes = PARAM_ROUTES.map((route) =>
    route.path === '/slow/:uid' ? { ...route, component: '/pg/blocked-slow' } : route
  )
  const { app, view } = await createRouter('/a', routes)
  let releaseSlow
  let markSlowStarted
  const slowGate = new Promise((resolve) => { releaseSlow = resolve })
  const slowStarted = new Promise((resolve) => { markSlowStarted = resolve })
  window.__fetchGates = new Map([['/pg/blocked-slow.html', slowGate]])
  window.__fetchSignal = (u) => {
    if (u === '/pg/blocked-slow.html') markSlowStarted()
  }
  try {
    await flush()
    view.beforeEnter = guardAfterFirst()
    const p1 = view.push('/slow/abc')
    await slowStarted
    await view.push('/a/xyz')  // p2：beforeEnter 第二次调用返回 false → 阻断
    releaseSlow()
    await p1.catch(() => {})
    await flush()
    assert.equal(view.current.fullPath, '/a', 'blocked p2 rolls back to last committed /a')
    assert.equal(view.current.params.uid, undefined, 'no staged uid leaked')
    assert.equal(view.current.params.agent_id, undefined, 'no staged agent_id leaked')
  } finally {
    releaseSlow()
    window.__fetchGates = null
    window.__fetchSignal = null
    app.destroy()
  }
})

// ---- v0.10.2 回归：页面自身 URL 同步 watcher 与在途导航 ----
// chat.html 模式：setup 读路由参数 + $watch 首轮立即把本地状态同步回路由。
// 修复前：构建期首轮回调发起同目标导航 → issue() 作废正在构建的导航票据 →
// 构建静默中止（首页跳转无反应）；直接加载时 activePage 为空、无短路可兜底，
// 退化成无限构建循环卡死页面。不变式：幂等导航（同提交态/同在途目标）不得作废在途导航。

const SYNC_ROUTES = [
  { path: '/a', component: '/pg/a' },
  { path: '/p/:agent_id', component: '/pg/sync' },
]
TEMPLATES['/pg/sync.html'] = page('pg-sync', `
  id = $router.query.session_id || ''
  agent_id = $router.params.agent_id || ''
  syncRoute = () => {
    $router.setParams({agent_id: agent_id})
    $router.setQuery({session_id: id})
  }
  $watch(() => [id, agent_id], () => {
    if (!agent_id) return
    syncRoute()
  })
  window.__c.sync = (window.__c.sync || 0) + 1
`)

const hangGuard = (ms, what) => new Promise((_, rej) => setTimeout(() => rej(new Error(what)), ms))

test('sync-route page: direct load commits without infinite build loop', async () => {
  const { app, host, view } = await Promise.race([
    createRouter('/p/7', SYNC_ROUTES),
    hangGuard(5000, 'navigation hung: infinite build loop'),
  ])
  await flush()
  assert.ok(host.querySelector('.pg-sync'), 'page mounted on direct load')
  assert.equal(view.current.fullPath, '/p/7')
  assert.equal(view.current.params.agent_id, '7')
  assert.equal(window.__c.sync, 1, 'page built exactly once')
  app.destroy()
})

test('sync-route page: push from other page commits (not superseded by its own sync)', async () => {
  const { app, host, view } = await createRouter('/a', SYNC_ROUTES)
  await flush()
  await Promise.race([
    view.push('/p/7'),
    hangGuard(5000, 'push hung: infinite build loop'),
  ])
  await flush()
  assert.ok(host.querySelector('.pg-sync'), 'pushed page mounted')
  assert.equal(view.current.fullPath, '/p/7')
  assert.equal(window.__c.sync, 1, 'page built exactly once')
  app.destroy()
})

test('empty target is not a valid navigation', async () => {
  const { app, view } = await createRouter('/a')
  await flush()
  assert.equal(view.matchTo(''), null, 'matchTo("") must not resolve to current path')
  assert.equal(view.resolveHref(''), '', 'resolveHref("") passes through empty')
  assert.equal(view.current.fullPath, '/a', 'current unchanged')
  app.destroy()
})

test('href-less anchor (pure @click) gets no href/active pollution', async () => {
  TEMPLATES['/pg/btn.html'] = `<!DOCTYPE html><html><head><title>t</title></head><body><a class="btn" @click="hits=(hits||0)+1">go</a></body>
<script setup>
hits = 0
</script></html>`
  const { app, host } = await createRouter('/btn', [{ path: '/btn', component: '/pg/btn' }])
  await flush()
  const a = host.querySelector('a.btn')
  assert.ok(a, 'anchor rendered')
  assert.ok(!a.hasAttribute('href'), 'no href injected into href-less anchor')
  assert.ok(!a.hasAttribute('active'), 'no active injected into href-less anchor')
  app.destroy()
})

test('dangerous anchor href neutralized: javascript:/data:text/html → about:blank（B1）', async () => {
  TEMPLATES['/pg/links.html'] = `<!DOCTYPE html><html><head><title>t</title></head><body>
    <a class="evil-js" href="javascript:fetch('/api/user/keys')">js</a>
    <a class="evil-data" href="data:text/html,<script>1</script>">data</a>
    <a class="ok-link" href="/b">ok</a>
  </body></html>`
  const { app, host } = await createRouter('/links', [{ path: '/links', component: '/pg/links' }])
  await flush()
  assert.equal(host.querySelector('a.evil-js')?.getAttribute('href'), 'about:blank', 'javascript: href 被中和')
  assert.equal(host.querySelector('a.evil-data')?.getAttribute('href'), 'about:blank', 'data:text/html href 被中和')
  assert.equal(host.querySelector('a.ok-link')?.getAttribute('href'), '/b', '正常路由链接不受影响')
  app.destroy()
})

test('routes reload disposes previous layout instances (no shell leak)', async () => {
  const { app, host, vr } = await createRouter('/x')
  await flush()
  const layoutDom = host.querySelector('.lay')
  const layoutInst = instanceOf(layoutDom)   // 实例挂在 layout 根（body 包装）上，.lay 是其子级
  assert.ok(layoutInst, 'layout instance attached')
  assert.equal(layoutInst.scope.active, true)
  setRouterRoutesSource(vr, { routes: ROUTES })
  await flush()
  assert.equal(layoutInst.scope.phase, 'disposed', 'old layout disposed on routes reload')
  assert.ok(host.querySelector('.lay'), 'new layout mounted after reload')
  app.destroy()
})

test('redirect to missing page: swallowed into error registry, no unhandled rejection', async () => {
  const { errorLog } = await import('../src/errors.js')
  const routes = [
    ...ROUTES,
    { path: '/redir-missing', redirect: '/missing' },
    { path: '/missing', component: '/pg/missing' },
  ]
  const { app, view } = await createRouter('/a', routes)
  await view.push('/redir-missing')   // 内部 fire-and-forget push('/missing')：404 失败
  await flush()
  assert.equal(view.current.fullPath, '/a', 'failed redirect leaves current page untouched')
  const navErr = errorLog.find((e) => e.kind === 'navigation')
  assert.ok(navErr, 'navigation failure recorded in registry')
  assert.match(navErr.message, /load page failed/)
  app.destroy()
})

test('initial mount to missing page: error-box page committed, no white screen', async () => {
  const { errorLog } = await import('../src/errors.js')
  // 初始 deep link 组件 404（挂载即 miss）：mount 不抛穿杀应用（白屏 = 视觉
  // 静默空白）——降级错误盒页照常 commit，布局外壳在、错误三处暴露。
  const routes = [
    ...ROUTES,
    { path: '/boot-missing', component: '/pg/missing', layout: 'default' },
  ]
  const { app, host, view } = await createRouter('/boot-missing', routes)
  await flush()
  assert.ok(host.querySelector('.lay'), 'layout shell mounted around error box')
  const box = host.querySelector('[vsrc="/pg/missing.html"]')
  assert.ok(box, 'error page committed with vsrc marker')
  assert.match(box.textContent, /页面加载失败/, 'error page visible')
  assert.match(box.textContent, /\/pg\/missing\.html/, 'error page names the failed page')
  assert.ok(box.querySelector('button'), 'error page offers a retry button')
  assert.equal(view.current.fullPath, '/boot-missing', 'bad deep link URL committed (visible + copyable)')
  const navErr = errorLog.find((e) => e.kind === 'navigation')
  assert.ok(navErr, 'mount failure recorded in registry')
  assert.match(navErr.message, /load page failed/)
  app.destroy()
})

// ---- vrouter title（双源：路由 nav.name 优先，页面 <title> 兜底；
//      虚拟 vrouter 只落宿主 __title，不碰 document.title）----
TEMPLATES['/pg/t1.html'] = `<!DOCTYPE html><html><head><title>Page One</title></head><body><div class="pg-t1">t1</div></body></html>`
TEMPLATES['/pg/t2.html'] = `<!DOCTYPE html><html><head><title>Page Two</title></head><body><div class="pg-t2">t2</div></body></html>`
const TITLE_ROUTES = [
  { path: '/t1', component: '/pg/t1' },
  { path: '/t2', component: '/pg/t2' },
]

test('vrouter title: page <title> 落 view.title + 宿主 __title，memory history 不碰 document.title', async () => {
  document.title = 'keep-me'
  const { app, vr, view } = await createRouter('/t1', TITLE_ROUTES)
  await flush()
  assert.equal(view.title, 'Page One')
  assert.equal(vr.__title, 'Page One')
  assert.equal(document.title, 'keep-me', '虚拟 vrouter 不得写 document.title')
  await view.push('/t2')
  await flush()
  assert.equal(view.title, 'Page Two')
  assert.equal(vr.__title, 'Page Two')
  app.destroy()
})

test('vrouter title: 路由节点 nav.instances 按 params 匹配出实例名，优先于页面 <title>', async () => {
  const routes = [
    { path: '/t3/:id', component: '/pg/t1', nav: {
      name: 'Category',
      instances: async () => [{ params: { id: 'ab12' }, name: 'Agent ab12' }],
    } },
    { path: '/t2', component: '/pg/t2' },
  ]
  const { app, view } = await createRouter('/t3/ab12', routes)
  await flush()
  assert.equal(view.title, 'Agent ab12')   // 实例名覆盖页面 <title> 与分类名
  await view.push('/t3/nope')
  await flush()
  assert.equal(view.title, 'Page One')     // 未命中实例 → 页面 <title>
  await view.push('/t2')
  await flush()
  assert.equal(view.title, 'Page Two')     // 无实例源 → 页面 <title>
  app.destroy()
})

test('vrouter title: onTitleChange 订阅随导航触发', async () => {
  const { app, view } = await createRouter('/t1', TITLE_ROUTES)
  await flush()
  const seen = []
  const off = view.onTitleChange((t) => seen.push(t))
  await view.push('/t2')
  await flush()
  assert.deepEqual(seen, ['Page Two'])
  off()
  app.destroy()
})

// ---- 导航前缀（navigation prefix）三层语义 ----
// 优先级：$router.prefix（vrouter[prefix] 实例声明）> 发起方 $mod.router_prefix（模块声明，
// 唯一的动态前缀通道，如 agent UI /agents/{id} → /a/{id}）> 路由表空间（#routePathPrefix：
// routes.js path_prefix，默认 = vrouter 所属模块挂载点）。
// 回归重点：兜底必须是路由表空间而不是发起方模块挂载点——库组件（官方组件挂在 /v）
// 在宿主页面（vbase 挂在根）里 push 相对路径时，按发起方拼前缀会得到 /v/xxx → catch-all 404。
const libRuntime = (extra = {}) => ({ $mod: { scoped: '/v', ...extra } })

test('navigation prefix: 跨模块 push 落在宿主路由空间，不带发起方 $mod.scoped', async () => {
  const { app, host, view } = await createRouter('/a')
  assert.equal(view.path_prefix, '', '路由空间默认 = vrouter 所属模块挂载点（根）')
  const info = view.normalizeRouteTarget('/b', null, { runtime: libRuntime() })
  assert.equal(info.navigationPrefix, '')
  assert.equal(info.path, '/b')

  await view.push('/b', null, { runtime: libRuntime() })
  await flush()
  assert.ok(host.querySelector('.pg-b'), 'page b mounted')
  assert.equal(view.current.fullPath, '/b')
  app.destroy()
})

test('navigation prefix: 兜底取 routes.js path_prefix（与发起方挂载点无关）', async () => {
  const { app, view } = await createRouter('/panel/a', ROUTES, null, { path_prefix: '/panel' })
  assert.equal(view.path_prefix, '/panel')
  const info = view.normalizeRouteTarget('/b', null, { runtime: libRuntime() })
  assert.equal(info.navigationPrefix, '/panel')
  assert.equal(info.path, '/panel/b')

  await view.push('/b', null, { runtime: libRuntime() })
  await flush()
  assert.equal(view.current.fullPath, '/panel/b')
  app.destroy()
})

test('navigation prefix: 发起方 $mod.router_prefix 优先于路由空间（agent UI 动态前缀通道）', async () => {
  const { app, view } = await createRouter('/panel/a', ROUTES, null, { path_prefix: '/panel' })
  const info = view.normalizeRouteTarget('/b', null, { runtime: libRuntime({ router_prefix: '/a/ab12' }) })
  assert.equal(info.navigationPrefix, '/a/ab12')
  assert.equal(info.path, '/a/ab12/b')
  app.destroy()
})

test('navigation prefix: vrouter[prefix] 实例声明优先于发起方与路由空间', async () => {
  const { app, view } = await createRouter('/panel/a', ROUTES, null, {
    path_prefix: '/panel', attrs: { prefix: '/panel' },
  })
  assert.equal(view.prefix, '/panel')
  const info = view.normalizeRouteTarget('/b', null, { runtime: libRuntime({ router_prefix: '/x' }) })
  assert.equal(info.navigationPrefix, '/panel')
  assert.equal(info.path, '/panel/b')
  app.destroy()
})

test('navigation prefix: @ 逃生口跳过全部前缀层（跨空间链接仍可用）', async () => {
  const { app, view } = await createRouter('/panel/a', ROUTES, null, { path_prefix: '/panel' })
  const info = view.normalizeRouteTarget('@/a', null, { runtime: libRuntime({ router_prefix: '/x' }) })
  assert.equal(info.bypassRouterPrefix, true)
  assert.equal(info.path, '/a')
  app.destroy()
})

test('guard redirect: 守卫 next(path) 落在路由表空间，不继承发起方前缀', async () => {
  const routes = [
    { path: '/x', component: '/pg/x' },
    { path: '/a', component: '/pg/a', meta: { deny: true } },
    { path: '/b', component: '/pg/b' },
  ]
  const beforeEnter = (to, from, next) => {
    if (to.meta?.deny) next('/b')
    else next()
  }
  const { app, host, view } = await createRouter('/x', routes, beforeEnter)
  await flush()
  assert.ok(host.querySelector('.pg-x'), 'initial page mounted')

  await view.push('/a', null, { runtime: libRuntime() })
  await flush()
  assert.ok(host.querySelector('.pg-b'), '守卫落点页面已渲染')
  assert.equal(view.current.fullPath, '/b', '落点按路由空间解析，不是 /v/b')
  app.destroy()
})

test('staging route state stays private until commit, including a failed setup', async () => {
  TEMPLATES['/pg/private-state.html'] = page('private-state', `window.__stagedPath = $router.current.path; await window.__stageWait`)
  TEMPLATES['/pg/failed-state.html'] = page('failed-state', `throw new Error('setup failed')`)
  let release
  window.__stageWait = new Promise(resolve => { release = resolve })
  const { app, host, view } = await createRouter('/a', [...ROUTES,
    {path:'/private-state',component:'/pg/private-state'}, {path:'/failed-state',component:'/pg/failed-state'}])
  const currentPage = view.activePage
  const { Watch, Cancel } = await import('../src/reactive.js')
  const seen = []
  const watcher = Watch(() => view.current.path, value => seen.push(value))
  try {
    const pending = view.push('/private-state')
    for (let i=0; i<20 && !window.__stagedPath; i++) await flush(5)
    assert.equal(window.__stagedPath, '/private-state')
    assert.equal(view.current.path, '/a')
    assert.equal(currentPage.runtime().$sys.$router.current.path, '/a')
    assert(host.querySelector('.pg-a'))
    release(); await pending; await flush()
    assert.equal(view.current.path, '/private-state')
    assert.deepEqual(seen, ['/a', '/private-state'])
    await assert.rejects(view.push('/failed-state'), /setup failed/)
    assert.equal(view.current.path, '/private-state')
    assert(host.querySelector('.private-state'))
  } finally { Cancel(watcher); app.destroy(); delete window.__stageWait; delete window.__stagedPath }
})
