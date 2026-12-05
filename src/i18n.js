/*
 * i18n.js — 国际化
 * Copyright (C) 2026 veypi <i@veypi.com>
 */

import { Wrap } from './reactive.js'

export function createI18nClass(Wrap, onLocale = () => {}) {
  const SYSTEM_LOCALE = 'system'
  // 留在工厂内部：隔离运行时会直接序列化这个函数，不能引用外部辅助函数。
  // system 只是用户偏好；文案、Intl 与 document.lang 始终使用真实语言标签。
  const resolveLocale = (preference, systemLanguage = globalThis.navigator?.language) => {
    if (preference !== SYSTEM_LOCALE) return preference || 'zh-CN'
    return String(systemLanguage || '').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
  }

  // 同一 ModuleContextManager 的各模块共享偏好，也共享订阅者集合。
  // WeakMap 不延长共享状态的生命周期。
  const listenerPools = new WeakMap()
  const poolFor = shared => {
    let pool = listenerPools.get(shared)
    if (!pool) {
      pool = new Set()
      listenerPools.set(shared, pool)
    }
    return pool
  }

class I18n {
  constructor(sharedState) {
    // 共享状态模式：ModuleContextManager 传入 sharedLocale 对象
    // 多个 I18n 实例共享同一个 locale，一处修改处处生效
    this._shared = sharedState || { locale: 'zh-CN', resolved: 'zh-CN', fallback: 'en-US' }
    if (!this._shared.locale) this._shared.locale = 'zh-CN'
    this._shared.resolved = resolveLocale(this._shared.locale)
    this.messages = Wrap({})
    this._formatters = new Map()
  }

  // locale 始终是实际生效的语言；preference 才可能是 system。
  get locale() { return this._shared.resolved }
  set locale(lang) { this.setLocale(lang) }
  get preference() { return this._shared.locale }

  get fallback() { return this._shared.fallback }

  setLocale(lang) {
    const preference = lang || 'zh-CN'
    const resolved = resolveLocale(preference)
    if (this._shared.locale === preference && this._shared.resolved === resolved) return this
    this._shared.locale = preference
    this._shared.resolved = resolved
    this.didChangeLocale(preference, resolved)
    return this
  }

  // 操作系统语言变化时由应用入口调用；仅 system 偏好需要重新解析。
  refreshLocale() {
    if (this._shared.locale !== SYSTEM_LOCALE) return this
    const resolved = resolveLocale(SYSTEM_LOCALE)
    if (this._shared.resolved === resolved) return this
    this._shared.resolved = resolved
    this.didChangeLocale(SYSTEM_LOCALE, resolved)
    return this
  }

  didChangeLocale(preference, resolved) {
    onLocale(resolved)
    this._formatters.clear()
    const state = { preference, locale: resolved }
    for (const listener of [...poolFor(this._shared)]) listener(state)
  }

  subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('i18n listener must be a function')
    const pool = poolFor(this._shared)
    pool.add(listener)
    return () => { pool.delete(listener) }
  }

  getLocale() {
    return this._shared.resolved
  }

  getPreference() {
    return this._shared.locale
  }

  load(messages, merge = true) {
    messages = messages || {}
    if (merge) {
      Object.keys(messages).forEach(lang => {
        if (!this.messages[lang]) this.messages[lang] = {}
        Object.keys(messages[lang] || {}).forEach(key => {
          this.messages[lang][key] = messages[lang][key]
        })
      })
    } else {
      Object.keys(this.messages).forEach(lang => delete this.messages[lang])
      Object.keys(messages).forEach(lang => {
        this.messages[lang] = messages[lang] || {}
      })
    }
    return this
  }

  t(key, options = {}) {
    const {
      locale: requestedLocale = this.locale,
      fallback = this.fallback,
      count,
      ...vars
    } = options
    const locale = resolveLocale(requestedLocale)
    const replaceVars = count === undefined ? vars : { ...vars, count }

    let str = this.messages[locale]?.[key]
      || this.messages[fallback]?.[key]
      || key

    if (count !== undefined && typeof str === 'object') {
      if (count === 0 && str.zero) str = str.zero
      else if (count === 1 && str.one) str = str.one
      else str = str.other || str.one || key
    }

    if (typeof str !== 'string') return key

    Object.keys(replaceVars).forEach(k => {
      const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      str = str.replace(new RegExp(`{{?${escaped}}}?`, 'g'), replaceVars[k])
    })

    return str
  }

  d(date, options = {}) {
    const { locale: requestedLocale = this.locale, ...fmtOptions } = options
    const locale = resolveLocale(requestedLocale)
    const cacheKey = `d:${locale}:${JSON.stringify(fmtOptions)}`
    if (!this._formatters.has(cacheKey)) {
      this._formatters.set(cacheKey, new Intl.DateTimeFormat(locale, {
        year: 'numeric', month: 'short', day: 'numeric', ...fmtOptions
      }))
    }
    const d = typeof date === 'string' ? new Date(date) : date
    return this._formatters.get(cacheKey).format(d)
  }

  n(num, options = {}) {
    const { locale: requestedLocale = this.locale, ...fmtOptions } = options
    const locale = resolveLocale(requestedLocale)
    const cacheKey = `n:${locale}:${JSON.stringify(fmtOptions)}`
    if (!this._formatters.has(cacheKey)) {
      this._formatters.set(cacheKey, new Intl.NumberFormat(locale, {
        minimumFractionDigits: 0, maximumFractionDigits: 2, ...fmtOptions
      }))
    }
    return this._formatters.get(cacheKey).format(num)
  }

  c(num, currency = 'CNY', options = {}) {
    return this.n(num, { style: 'currency', currency, ...options })
  }

  rtf(value, unit = 'day', options = {}) {
    const { locale: requestedLocale = this.locale, ...fmtOptions } = options
    const locale = resolveLocale(requestedLocale)
    const cacheKey = `rtf:${locale}:${JSON.stringify(fmtOptions)}`
    if (!this._formatters.has(cacheKey)) {
      this._formatters.set(cacheKey, new Intl.RelativeTimeFormat(locale, {
        numeric: 'auto', ...fmtOptions
      }))
    }
    return this._formatters.get(cacheKey).format(value, unit)
  }

  has(key, locale = this.locale) {
    locale = resolveLocale(locale)
    const value = this.messages[locale]?.[key]
    if (value === undefined) return false
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return true
    return value.one !== undefined || value.other !== undefined
  }

  getLocales() {
    return Object.keys(this.messages)
  }
}


I18n.resolveLocale = resolveLocale
return I18n
}

export default createI18nClass(Wrap, lang => { document.documentElement.lang = lang })
