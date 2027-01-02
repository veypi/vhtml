/*
 * router/history.js — history 适配层：memory 实现、browser 单例、注册表
 */

import { Wrap } from '../reactive.js'
import { isHttpUrl, hasRouterEscape, stripRouterEscape, normalizeHistoryHref, pathFromHref } from './util.js'

const routerHistories = new Map()
let browserHistory = null

export function notifyHistoryListeners(listeners, payload) {
  Array.from(listeners).forEach(listener => listener(payload))
}

export function assignLocation(locationState, href, baseHref = window.location.href) {
  try {
    const url = new URL(href, baseHref)
    Object.assign(locationState, {
      href: url.href,
      origin: url.origin,
      protocol: url.protocol,
      host: url.host,
      hostname: url.hostname,
      port: url.port,
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
    })
  } catch (error) {
    Object.assign(locationState, {
      href: href || '/',
      origin: window.location.origin,
      protocol: window.location.protocol,
      host: window.location.host,
      hostname: window.location.hostname,
      port: window.location.port,
      pathname: href || '/',
      search: '',
      hash: '',
    })
  }
}

export function assertRouterHistory(history, name = 'history') {
  const required = ['href', 'origin', 'push', 'replace', 'go', 'back', 'forward', 'onChange']
  for (const key of required) {
    if (!(key in history) || (['push', 'replace', 'go', 'back', 'forward', 'onChange'].includes(key) && typeof history[key] !== 'function')) {
      throw new Error(`router history "${name}" must provide ${key}`)
    }
  }
  return history
}

export function createMemoryHistory(initial = '/', options = {}) {
  if (initial && typeof initial === 'object') {
    options = initial
    initial = options.initial || '/'
  }
  const origin = options.origin || window.location.origin
  const baseHref = options.baseHref || `${origin}/`
  const listeners = new Set()
  const location = Wrap({})
  let stack = [normalizeHistoryHref(initial, baseHref, origin) || baseHref]
  let states = [options.state || null]
  let index = 0
  assignLocation(location, stack[index], baseHref)

  const emit = (type, source = null) => {
    const href = stack[index]
    assignLocation(location, href, baseHref)
    notifyHistoryListeners(listeners, {
      type,
      to: pathFromHref(href, baseHref),
      url: href,
      state: states[index],
      source,
      committed: true,
    })
  }

  const resolve = (to) => normalizeHistoryHref(to, stack[index] || baseHref, origin)

  const api = {
    type: 'memory',
    affectsDocument: false,
    get href() { return stack[index] },
    get origin() { return origin },
    get index() { return index },
    get entries() { return stack.slice() },
    get location() { return location },
    onChange(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    request(type, to, source = null) {
      notifyHistoryListeners(listeners, { type, to, source, committed: false })
    },
    push(to, source = null, state = null) {
      const href = resolve(to)
      if (!href) return
      stack = stack.slice(0, index + 1)
      states = states.slice(0, index + 1)
      stack.push(href)
      states.push(state)
      index = stack.length - 1
      emit('push', source)
    },
    replace(to, source = null, state = states[index] || null) {
      const href = resolve(to)
      if (!href) return
      stack[index] = href
      states[index] = state
      emit('replace', source)
    },
    go(n) {
      const nextIndex = index + Number(n)
      // 越界 = 没有那一级：静默不退（back(fallback) 的判定走 canGoBack）
      if (!Number.isFinite(nextIndex) || nextIndex < 0 || nextIndex >= stack.length) return
      index = nextIndex
      emit('popstate')
    },
    back() { this.go(-1) },
    forward() { this.go(1) },
    // 栈内还有上一级可回（栈底 = false）
    canGoBack() { return index > 0 },
  }
  location.assign = (to) => api.push(to)
  location.replace = (to) => api.replace(to)
  location.reload = () => {}
  const history = {
    get length() { return stack.length },
    get state() { return states[index] || null },
    pushState(state, _title, url) {
      if (url !== undefined && url !== null) api.push(url, null, state)
    },
    replaceState(state, _title, url) {
      if (url !== undefined && url !== null) api.replace(url, null, state)
      else states[index] = state
    },
    go(n) { api.go(n) },
    back() { api.back() },
    forward() { api.forward() },
    push(to) { api.push(to) },
    replace(to) { api.replace(to) },
  }
  api.history = history
  return api
}

let browserPopInterceptor = null

/**
 * 注册浏览器 popstate 拦截器：仅对明确的后退（vhtml 序号算出 step > 0）调用 fn()。
 * fn 返回 true 表示本次 Back 已由外部（如 OS 窗口内 memory router）消费：框架用
 * history.go(step) 抵消本次浏览器遍历并吞掉恢复产生的 popstate（不通知 browser router）；
 * 返回 false 或抛错均回落原生 popstate。返回幂等注销函数（只注销本次注册的 fn）。
 */
export function setBrowserPopInterceptor(fn) {
  const next = typeof fn === 'function' ? fn : null
  browserPopInterceptor = next
  return () => {
    if (next && browserPopInterceptor === next) browserPopInterceptor = null
  }
}

export function getBrowserHistory() {
  if (browserHistory) return browserHistory
  const listeners = new Set()
  const emit = (payload) => notifyHistoryListeners(listeners, payload)
  // 系统历史栈是共享的（页面上可能有多个 vrouter，只有一个是真实的系统路由视图），
  // vhtml 不假装拥有它的栈：只把自己 push 出去的条目写成 {__vhtmlDepth: n}，
  // 读「当前条目」里的这个值就得到应用内层级——条目自带，后退/前进/刷新后都还准。
  const depthOf = () => {
    const d = window.history.state && window.history.state.__vhtmlDepth
    return Number.isFinite(d) && d > 0 ? d : 0
  }
  // __vhtmlSeq 沿栈单调递增（replace 保留当前序号）：用于精确计算浏览器回退步数，
  // 使被接管的 Back 可用 history.go(step) 退回原条目而不增删历史项。hash 复制产生的
  // 同序号条目或外部无序号条目算不出正 step → 不拦截，回落原生行为。
  const seqOf = (state) => {
    const seq = state && state.__vhtmlSeq
    return Number.isFinite(seq) && seq > 0 ? seq : null
  }
  let seqCounter = seqOf(window.history.state) || 0
  let currentSeq = seqOf(window.history.state)
  if (currentSeq === null) {
    currentSeq = ++seqCounter
    window.history.replaceState({ ...(window.history.state || {}), __vhtmlSeq: currentSeq }, '', window.location.href)
  }
  let restoreTargetSeq = null
  window.addEventListener('popstate', () => {
    if (restoreTargetSeq !== null) {
      const seq = seqOf(window.history.state)
      if (seq === restoreTargetSeq) {
        restoreTargetSeq = null
        return
      }
      // 非本次补偿遍历（如恢复未到达后用户又手动导航）：不吞真实导航
      restoreTargetSeq = null
    }
    const targetSeq = seqOf(window.history.state)
    const step = targetSeq !== null && currentSeq !== null ? currentSeq - targetSeq : 0
    if (step > 0 && browserPopInterceptor) {
      let handled = false
      try {
        handled = !!browserPopInterceptor()
      } catch (error) {
        console.error('[vhtml] browser popstate interceptor failed', error)
      }
      if (handled) {
        restoreTargetSeq = currentSeq
        window.history.go(step)
        return
      }
    }
    currentSeq = targetSeq
    emit({ type: 'popstate', url: window.location.href, committed: true })
  })
  browserHistory = {
    type: 'browser',
    affectsDocument: true,
    get href() { return window.location.href },
    get origin() { return window.location.origin },
    get location() { return window.location },
    get history() { return window.history },
    onChange(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    request(type, to, source = null) {
      emit({ type, to, source, committed: false })
    },
    push(to, source = null) {
      currentSeq = ++seqCounter
      window.history.pushState({ __vhtmlSeq: currentSeq, __vhtmlDepth: depthOf() + 1 }, '', to)
      emit({ type: 'push', to, url: window.location.href, source, committed: true })
    },
    replace(to, source = null) {
      // 保留条目上其它 state 字段与序号，只改写层级
      if (currentSeq === null) currentSeq = ++seqCounter
      window.history.replaceState({ ...(window.history.state || {}), __vhtmlSeq: currentSeq, __vhtmlDepth: depthOf() }, '', to)
      emit({ type: 'replace', to, url: window.location.href, source, committed: true })
    },
    go(n) { window.history.go(n) },
    back() { window.history.back() },
    forward() { window.history.forward() },
    // 当前条目的应用内层级 > 0：back() 回的是应用内的上一跳；= 0 则再退一步
    // 就出应用（初始/外站条目），back(fallback) 据此改用 fallback。
    canGoBack() { return depthOf() > 0 },
  }
  return browserHistory
}

export function registerRouterHistory(name, history) {
  if (!name || typeof name !== 'string') {
    throw new Error('registerRouterHistory: name must be a non-empty string')
  }
  if (name === 'browser' || name === 'window' || name === 'memory') {
    throw new Error(`registerRouterHistory: "${name}" is a built-in history name`)
  }
  routerHistories.set(name, assertRouterHistory(history, name))
  return history
}

export function prefixInitial(initial, routerPrefix) {
  if (hasRouterEscape(initial)) return stripRouterEscape(initial)
  if (!initial && routerPrefix) return routerPrefix
  if (!routerPrefix || !initial || isHttpUrl(initial)) return initial
  if (!initial.startsWith('/')) initial = `/${initial}`
  if (initial === routerPrefix || initial.startsWith(`${routerPrefix}/`)) return initial
  return `${routerPrefix}${initial}`
}

export function resolveRouterHistory(node, routerPrefix = '') {
  const name = (node.getAttribute('history') || 'browser').trim() || 'browser'
  if (name === 'browser' || name === 'window') return getBrowserHistory()
  const initial = node.hasAttribute('initial') ? node.getAttribute('initial') : routerPrefix || '/'
  if (name === 'memory') return createMemoryHistory(prefixInitial(initial, routerPrefix))
  const history = routerHistories.get(name)
  if (history) return history
  console.warn(`[vhtml] vrouter history "${name}" 未注册，已创建独立 memory history`)
  return createMemoryHistory(prefixInitial(initial, routerPrefix))
}
