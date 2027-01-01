/*
 * browser_back_interceptor.test.js — 浏览器 Back 接管与原生兜底（history.go 抵消遍历，不污染历史栈）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setupDom } from './harness.js'

setupDom()

const { getBrowserHistory, setBrowserPopInterceptor } = await import('../src/router/history.js')
const h = getBrowserHistory()

// 同步模拟浏览器 session history 遍历：落到目标条目 state/URL 后派发 popstate。
// history.go(n) 用桩记录补偿步数，并同步模拟补偿遍历回到出发条目（同时覆盖重入路径）。
function simulateBackTo(targetState, targetUrl) {
  const fromState = window.history.state
  const fromUrl = window.location.href
  const goCalls = []
  const origGo = window.history.go
  window.history.go = (n) => {
    goCalls.push(n)
    window.history.replaceState(fromState, '', fromUrl)
    window.dispatchEvent(new window.Event('popstate'))
  }
  try {
    window.history.replaceState(targetState, '', targetUrl)
    window.dispatchEvent(new window.Event('popstate'))
  } finally {
    window.history.go = origGo
  }
  return goCalls
}

test('browser back interceptor: 接管时 history.go(step) 退回原条目且主路由零通知，注销后回落原生', () => {
  const seen = []
  const offSeen = h.onChange((e) => { if (e.type === 'popstate') seen.push(e.url) })

  const originUrl = window.location.origin + '/bt-start'
  window.history.replaceState({ __vhtmlDepth: 0 }, '', originUrl)
  h.replace('/bt-a')          // 初始无序号条目先补 __vhtmlSeq，再 replace 保留序号
  const aState = { ...window.history.state }
  const aUrl = window.location.href
  h.push('/bt-b')
  const bState = { ...window.history.state }
  const bUrl = window.location.href
  h.push('/bt-c')
  const cState = { ...window.history.state }
  const cUrl = window.location.href

  // 1) 未注册拦截器：原生 Back 正常 emit，currentSeq 同步到 a
  let goCalls = simulateBackTo(aState, aUrl)
  assert.deepEqual(goCalls, [])
  assert.deepEqual(seen, [aUrl])

  // 前进回 c 后，从 c 直接跨 2 步退到 a：补偿 go(+2)，且两个 popstate 都不通知主路由
  simulateBackTo(cState, cUrl) // 无拦截器时先回到 c，对齐 currentSeq
  seen.length = 0
  let calls = 0
  const off = setBrowserPopInterceptor(() => { calls++; return true })
  goCalls = simulateBackTo(aState, aUrl)
  assert.equal(calls, 1, '明确后退触发一次拦截器')
  assert.deepEqual(goCalls, [2], '跨 2 步 Back → history.go(2) 一次退回原条目')
  assert.equal(window.location.href, cUrl, '地址栏恢复接管前 URL')
  assert.equal(window.history.state.__vhtmlSeq, cState.__vhtmlSeq, '原条目序号未变')
  assert.deepEqual(seen, [], '被接管的 popstate 与补偿 popstate 均不通知 browser router')

  // 2) 拦截器返回 false：不补偿，正常发原生 popstate
  const offFalse = setBrowserPopInterceptor(() => false)
  goCalls = simulateBackTo(bState, bUrl)
  assert.deepEqual(goCalls, [], '返回 false 不补偿')
  assert.deepEqual(seen, [bUrl], '返回 false 走原生 Back')
  offFalse()

  // 3) 注销语义：旧 disposer 不误杀新拦截器，当前 disposer 幂等注销
  const offA = setBrowserPopInterceptor(() => true)
  const offB = setBrowserPopInterceptor(() => false)
  offA()
  goCalls = simulateBackTo(aState, aUrl)
  assert.deepEqual(goCalls, [], 'offB 仍在生效（返回 false）')
  offB()
  offB()
  simulateBackTo(aState, aUrl)
  assert.ok(seen.length >= 3, '全部注销后回落原生 popstate')

  off()
  offSeen()
})

test('browser back interceptor: replace 保留序号；前进/同序号/无序号不拦截；抛错回落原生', () => {
  const seen = []
  const offSeen = h.onChange((e) => { if (e.type === 'popstate') seen.push(e.url) })

  setBrowserPopInterceptor(null)
  h.replace('/bt2-x')
  const xSeq = window.history.state.__vhtmlSeq
  h.replace('/bt2-xr')
  assert.equal(window.history.state.__vhtmlSeq, xSeq, 'replace 不改 __vhtmlSeq')
  const xrState = { ...window.history.state }
  const xrUrl = window.location.href
  h.push('/bt2-y')
  const yState = { ...window.history.state }
  const yUrl = window.location.href
  assert.ok(yState.__vhtmlSeq > xSeq)

  // 前进（先原生退到 xr，再前进回 y）：step < 0，拦截器不调用
  simulateBackTo(xrState, xrUrl)
  seen.length = 0
  let calls = 0
  const off = setBrowserPopInterceptor(() => { calls++; return true })
  let goCalls = simulateBackTo(yState, yUrl)
  assert.equal(calls, 0, '前进不调用拦截器')
  assert.deepEqual(goCalls, [])
  assert.deepEqual(seen, [yUrl])

  // 同序号（hash 复制同 state）与无序号条目：不拦截，回落原生
  goCalls = simulateBackTo(yState, yUrl + '#s')
  assert.equal(calls, 0, '同序号 step=0 不调用拦截器')
  assert.deepEqual(goCalls, [])
  simulateBackTo({ __vhtmlDepth: 1 }, window.location.origin + '/bt2-ext')
  assert.equal(calls, 0, '目标无 __vhtmlSeq 不调用拦截器')

  // 抛错：console.error 暴露错误，不补偿，回落原生 popstate
  h.push('/bt2-z')
  simulateBackTo(yState, yUrl) // 原生退到 y，currentSeq = ySeq
  seen.length = 0
  const origErr = console.error
  const errs = []
  const offThrow = setBrowserPopInterceptor(() => { throw new Error('boom') })
  console.error = (...args) => { errs.push(args) }
  try {
    goCalls = simulateBackTo(xrState, xrUrl)
  } finally {
    console.error = origErr
  }
  assert.equal(errs.length, 1, '抛错经 console.error 暴露')
  assert.deepEqual(goCalls, [], '抛错不做 history.go 补偿')
  assert.deepEqual(seen, [xrUrl], '抛错后原生 popstate 仍发给主路由')

  offThrow()
  off()
  offSeen()
})
