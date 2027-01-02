/* 组件槽规则：override/soft/append、vbind/config、实例身份与错误诊断。 */
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { setupDom } from './harness.js'
setupDom()
const { default: moduleContextManager } = await import('../src/module.js')
const { default: VHTML } = await import('../src/index.js')
const { default: templateLoader } = await import('../src/loader.js')

const HOST_HTML = `<!DOCTYPE html><html><head><title>host</title></head><body>
  <div class="host-box"><vslot name="" vbind="session_id, doSend"><span class="fb">fallback-content</span></vslot></div>
  </body><script setup>
    session_id = 'session-1'
    sent = 0
    doSend = () => { sent++ }
  </script></html>`
const RULE_HTML = `<!DOCTYPE html><html><head><style>.rule { color: red }</style></head><body>
  <button class="rule" @click="count++">{{ label }}:{{ count }}:{{ config.style || '' }}:{{ session_id }}</button>
  <button class="call" @click="doSend()">Call</button>
  </body><script setup>
    label = 'first'
    count = 0
    session_id = ''
    doSend = null
    config = {}
  </script></html>`
const SECOND_HTML = `<!DOCTYPE html><html><body>
  <button class="second" @click="count++">{{ label }}:{{ count }}:{{ config.style || '' }}</button>
  </body><script setup>label = 'second'; count = 0; config = {}</script></html>`

let liveHtml = `<!DOCTYPE html><html><body><span class="live">v1</span></body></html>`
function fixtureFor(pathname) {
  if (pathname.endsWith('/x/host.html')) return HOST_HTML
  if (pathname.endsWith('/x/rule.html')) return RULE_HTML
  if (pathname.endsWith('/x/second.html')) return SECOND_HTML
  if (pathname.endsWith('/x/live.html')) return liveHtml
  return null
}

const HEADERS = new Headers()
const fetchCount = new Map()
globalThis.fetch = window.fetch = async (url) => {
  const raw = String(url)
  fetchCount.set(raw, (fetchCount.get(raw) || 0) + 1)
  const text = fixtureFor(new URL(raw, 'http://localhost').pathname)
  return { ok: !!text, status: text ? 200 : 404, headers: HEADERS, text: async () => text || '' }
}
const flush = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms))

let current = null
const apps = []
afterEach(() => {
  for (const app of apps) app.destroy()
  apps.length = 0
  moduleContextManager.setSlotOverrides('test', [])
  moduleContextManager.clear()
  document.body.innerHTML = ''
})

async function mountHost(inner = '') {
  const host = document.createElement('div')
  host.innerHTML = `<x-host>${inner}</x-host>`
  document.body.appendChild(host)
  const app = new VHTML({ target: host, data: {} })
  apps.push(app)
  await app.ready
  await flush()
  current = host
  return { host, app }
}

const setRules = (rules) => moduleContextManager.setSlotOverrides('test', rules)
const rule = (url, extra = {}) => ({ component: '/x/host.html', slot: '', url, ...extra })
const text = (selector, host = current) => host?.querySelector(selector)?.textContent || null
const firstButton = () => current?.querySelector('.rule')

test('override 挂载完整组件并压过 fallback，vbind/config 作为 props 传入', async () => {
  const { host } = await mountHost()
  setRules([rule('/x/rule.html', { config: { style: 'primary' } })])
  await flush(); await flush()
  assert.match(text('.rule'), /first:0:primary:session-1/)
  assert.equal(text('.fb'), null)
  assert.ok(document.head.querySelector('style[vref="/x/rule"]'))

  host.querySelector('x-host').$data.session_id = 'session-2'
  await flush()
  assert.match(text('.rule'), /session-2/)
  firstButton().click()
  await flush()
  assert.match(text('.rule'), /first:1:primary:session-2/)
  host.querySelector('.call').click()
  assert.equal(host.querySelector('x-host').$data.sent, 1)
})

test('优先级：override 压 projected；soft 让位 projected，无投影时替换 fallback', async () => {
  await mountHost('<span class="proj">projected-content</span>')
  setRules([rule('/x/rule.html')])
  await flush(); await flush()
  assert.ok(text('.rule'))
  assert.equal(text('.proj'), null)

  setRules([rule('/x/rule.html', { mode: 'soft' })])
  await flush(); await flush()
  assert.equal(text('.rule'), null)
  assert.equal(text('.proj'), 'projected-content')

  await mountHost()
  await flush(); await flush()
  assert.ok(text('.rule'))
  assert.equal(text('.fb'), null)
})

test('append 保留原内容，config 更新和规则重排不重挂兄弟实例', async () => {
  await mountHost()
  setRules([
    rule('/x/rule.html', { mode: 'append', config: { style: 'one' } }),
    rule('/x/second.html', { mode: 'append', config: { style: 'two' } }),
  ])
  await flush(); await flush()
  assert.equal(text('.fb'), 'fallback-content')
  const originalFirst = firstButton()
  const originalSecond = current.querySelector('.second')
  originalFirst.click()
  originalSecond.click()
  await flush()
  assert.match(originalFirst.textContent, /first:1:one/)
  assert.match(originalSecond.textContent, /second:1:two/)

  setRules([
    rule('/x/second.html', { mode: 'append', config: { style: 'two-next' } }),
    rule('/x/rule.html', { mode: 'append', config: { style: 'one-next' } }),
  ])
  await flush(); await flush()
  const items = Array.from(current.querySelectorAll('.v-slot-item'))
  assert.equal(items[0].querySelector('.second'), originalSecond)
  assert.equal(items[1].querySelector('.rule'), originalFirst)
  assert.match(originalFirst.textContent, /first:1:one-next/)
  assert.match(originalSecond.textContent, /second:1:two-next/)
})

test('同槽多条 override 最后一条生效，清空规则完整回退', async () => {
  await mountHost()
  setRules([rule('/x/rule.html'), rule('/x/second.html')])
  await flush(); await flush()
  assert.equal(text('.rule'), null)
  assert.ok(text('.second'))
  const hits = moduleContextManager.slotOverrideHits()
  assert.equal(hits.length, 1, '只有实际挂载的胜出规则计入 hit')
  assert.equal(hits[0].url, '/x/second.html')
  setRules([])
  await flush(); await flush()
  assert.equal(text('.second'), null)
  assert.equal(text('.fb'), 'fallback-content')
  assert.equal(moduleContextManager.slotOverridesFor('/x/host', '').length, 0)
  assert.equal(document.head.querySelector('style[vref="/x/second"]'), null)
  assert.equal(moduleContextManager.slotOverrideHits().length, 0)
})

test('规则卸载只在最后一个同 ref 实例消失后释放样式', async () => {
  const shared = document.createElement('div')
  shared.innerHTML = '<x-rule></x-rule>'
  document.body.appendChild(shared)
  const app = new VHTML({target: shared, data: {}})
  apps.push(app)
  await app.ready
  await flush()
  await mountHost()
  setRules([rule('/x/rule.html')])
  await flush(); await flush()
  assert.ok(document.head.querySelector('style[vref="/x/rule"]'))
  setRules([])
  await flush(); await flush()
  assert.ok(document.head.querySelector('style[vref="/x/rule"]'), '另一个 x-rule 仍在使用样式')
})

test('组件失败可见且记住错误，不因响应式重算反复请求，显式重发规则按新代际重试', async () => {
  await mountHost()
  setRules([rule('/x/missing.html')])
  await flush(); await flush(); await flush()
  assert.ok(current.querySelector('.vhtml-error'))
  const errors = moduleContextManager.slotOverrideErrors()
  assert.equal(errors.length, 1)
  assert.equal(errors[0].url, '/x/missing.html')
  const count = () => Array.from(fetchCount.entries())
    .filter(([url]) => url.includes('/x/missing.html'))
    .reduce((sum, [, n]) => sum + n, 0)
  const before = count()
  moduleContextManager.slotOverrideVersion.v++
  await flush(); await flush()
  assert.equal(count(), before, '纯响应式重算不得重试失败组件')
  setRules([rule('/x/missing.html')])
  await flush(); await flush(); await flush()
  assert.ok(count() > before, '显式重发规则分配新 gen 应重挂重试')
})

test('clearScoped 后同规则重发按新代际重挂，同 tick 先清后加同样生效', async () => {
  liveHtml = `<!DOCTYPE html><html><body><span class="live">v1</span></body></html>`
  await mountHost()
  setRules([rule('/x/live.html')])
  await flush(); await flush()
  assert.equal(text('.live'), 'v1')
  const firstNode = current.querySelector('.live')

  liveHtml = `<!DOCTYPE html><html><body><span class="live">v2</span></body></html>`
  templateLoader.clearScoped('/x/live.html', { keepLive: true })
  setRules([rule('/x/live.html')])
  await flush(); await flush()
  assert.equal(text('.live'), 'v2')
  assert.notEqual(current.querySelector('.live'), firstNode)

  const secondNode = current.querySelector('.live')
  liveHtml = `<!DOCTYPE html><html><body><span class="live">v3</span></body></html>`
  templateLoader.clearScoped('/x/live.html', { keepLive: true })
  setRules([])
  setRules([rule('/x/live.html')])
  await flush(); await flush()
  assert.equal(text('.live'), 'v3')
  assert.notEqual(current.querySelector('.live'), secondNode)
  templateLoader.clearScoped('/x/live.html')
})

test('base override 纯 config 变化只更新 prop 不重挂组件', async () => {
  await mountHost()
  setRules([rule('/x/rule.html', { config: { style: 'a' } })])
  await flush(); await flush()
  const button = firstButton()
  assert.match(button.textContent, /first:0:a:session-1/)
  setRules([rule('/x/rule.html', { config: { style: 'b' } })])
  await flush(); await flush()
  assert.equal(firstButton(), button)
  assert.match(button.textContent, /first:0:b:session-1/)
})

test('无 .html 后缀的规则 url 卸载时同步清掉 descriptor 缓存与样式', async () => {
  await mountHost()
  setRules([rule('/x/rule')])
  await flush(); await flush()
  assert.equal(templateLoader.cache.has('http://localhost/x/rule.html'), true)
  assert.ok(document.head.querySelector('style[vref="/x/rule"]'))
  setRules([])
  await flush(); await flush()
  assert.equal(templateLoader.cache.has('http://localhost/x/rule.html'), false)
  assert.equal(document.head.querySelector('style[vref="/x/rule"]'), null)
})

test('注册表校验：mode/config/槽名与来源整组替换', () => {
  assert.throws(() => moduleContextManager.setSlotOverrides('', []), /source/)
  assert.throws(() => setRules([rule('/x', { mode: 'hard' })]), /override\|soft\|append/)
  assert.throws(() => setRules([rule('/x', { config: [] })]), /config must be an object/)
  assert.throws(() => setRules([rule('/x', { slot: 'bad name' })]), /slot name/)
  setRules([rule('/x/rule.html')])
  const rows = moduleContextManager.slotOverridesFor('/x/host', '')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].component, '/x/host')
  assert.equal(rows[0].source, 'http://localhost/x/rule.html')
  assert.equal(rows[0].mode, 'override')
})
