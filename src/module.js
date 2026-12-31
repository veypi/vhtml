/*
 * module.js — 模块上下文与环境配置
 * Copyright (C) 2024 veypi <i@veypi.com>
 *
 * 管理模块级 scoped 上下文、运行时创建、env.js 配置加载。
 * 合并原 context.js，消除 createRuntimeEnv 零价值包装。
 */

import { Wrap, Watch, EnsureWrap, defineProperty } from './reactive.js'
import EventBus from './vbus.js'
import I18n from './i18n.js'
import {
  ModuleResources,
  moduleIdentity,
  readModuleMeta,
  normalizeScoped,
  resourceMatcher,
  platformResources,
  bootstrapHref,
} from './resource.js'
export { normalizeScoped, getModulePath } from './resource.js'
import { moduleRecord, registerModule } from './execution/context.js'
import { NativeExecutor } from './execution/native.js'
import { templateRef } from './url.js'
import { markTimeline } from './timeline.js'
import { ModuleManifests } from './manifest.js'

// ---- define 登记表（__vhtml_dev.defines） ----

const defineRegistry = []
const summarizeOpts = (opts = {}) =>
  ['get', 'set', 'writable', 'configurable', 'enumerable']
    .filter((k) => opts && opts[k] !== undefined)
    .join(',') || '-'
const recordDefine = (target, name, opts) => {
  defineRegistry.push({ name, target, opts: summarizeOpts(opts) })
}
if (typeof window !== 'undefined' && window.__vhtml_dev) {
  window.__vhtml_dev.defines = defineRegistry
}

// ---- 模块上下文 ----

export function createModuleContext(
  scoped,
  sharedLocale,
  initial = {},
  broadcast = null,
  globals = null,
  resources = null
) {
  const mod = { ...initial }
  mod.scoped = scoped
  mod.$bus = new EventBus(broadcast)
  mod.$i18n = new I18n(sharedLocale)
  mod.$t = (key, params = {}) => mod.$i18n.t(key, params)
  resources ||= new ModuleResources({
    ...moduleIdentity(scoped, window.location.origin),
    unsafe: false,
  })
  mod.fetch = async (url, options) => {
    const lease = await resources.open(url, options)
    lease.release()
    return lease.response
  }

  // 内置件 = 装配期 define 锁只读（v0.10.1，lockProperty 语义并入 define 原语）：
  // raw 对象上走纯 defineProperty 语义；env.js 后赋值/再定义同名 → 原生
  // TypeError——先定义者不可覆盖
  const readonly = { writable: false, configurable: false }
  for (const key of ['scoped', '$bus', '$i18n', '$t', 'fetch']) {
    defineProperty(mod, key, mod[key], readonly)
  }
  const wrapped = EnsureWrap(mod, globals || undefined)
  // define 绑本模块（显式 local 目标的写入通道；global 目标走 all.define）
  defineProperty(
    wrapped,
    'define',
    (key, value, opts) => {
      const r = defineProperty(wrapped, key, value, opts)
      recordDefine(scoped || '/', key, opts)
      return r
    },
    readonly
  )
  return wrapped
}

// ---- 系统/上下文运行时 ----

export function createSystemContext(parent = null, initial = {}) {
  const sys = Object.create(parent || null)

  if (initial && typeof initial === 'object') {
    Object.assign(sys, initial)
  }

  return sys
}

// runtime 显式标记（取代鸭子类型判定 $mod/$sys/scoped）
export const RUNTIME = Symbol('vhtmlRuntime')

export function createRuntimeContext(
  parent = null,
  mod = null,
  initialSys = {}
) {
  const parentSys = parent?.$sys || null
  const runtimeMod = mod || parent?.$mod || null
  const runtime = {
    $sys: createSystemContext(parentSys, initialSys),
    $mod: EnsureWrap(runtimeMod),
    routeState: Object.hasOwn(initialSys, '$router')
      ? null
      : parent?.routeState || null,
  }
  runtime[RUNTIME] = true
  if (!Object.prototype.hasOwnProperty.call(initialSys || {}, '$router')) {
    const inheritedRouter = parentSys?.$router
    const routerView = inheritedRouter?.__routerView || inheritedRouter
    if (routerView && typeof routerView.createRuntimeProxy === 'function') {
      runtime.$sys.$router = routerView.createRuntimeProxy(runtime)
    }
  }
  return runtime
}

// ---- alias 规则（URL 键）----
//
// 组件标签推导逻辑候选路径：<ai-box> → '/ai/box'（compiler-attrs.js
// resolveComponentUrl）。alias 规则把候选映射成 origin 绝对地址（'@' 转义
// 前缀由调用方补，resource.js resolve 处理）。键两形态：'.html' 结尾 =
// 精确文件键（与候选+'.html' 全等匹配），否则 = 目录前缀键（段边界最长
// 前缀匹配，'/ai' 不命中 '/aix'）。命中优先级：精确 > 最长前缀；同具体度
// 按表档 primary > scoped > global。归一化仅此一处，注册与查表共用。

export function isExactAliasKey(key) {
  return key.endsWith('.html')
}

// 槽名白名单：'\n' 是规则键分隔符，含换行的槽名可与另一条 (组件, 槽) 撞键
const SLOT_NAME_RE = /^[a-zA-Z0-9_-]*$/
export function isValidSlotName(slot) {
  return SLOT_NAME_RE.test(slot == null ? '' : String(slot))
}

export function normalizeAliasKey(key) {
  if (typeof key !== 'string' || !key)
    throw new Error(`addAlias: key must be a non-empty string, got "${key}"`)
  let k = key
  while (k.length > 1 && k.endsWith('/')) k = k.slice(0, -1)
  if (!k.startsWith('/') || k === '/')
    throw new Error(
      `addAlias: key must be an absolute logical path below /, got "${key}"`
    )
  if (
    !/^\/[a-z0-9._\-/]+$/.test(k) ||
    // 首段为空是前导 '/'（正常）；其余空段（'//'）与 . / .. 一律拒绝
    k.split('/').slice(1).some((seg) => !seg || seg === '.' || seg === '..')
  )
    throw new Error(
      `addAlias: key must be lowercase path segments (no empty, . or ..), got "${key}"`
    )
  return k
}

export function normalizeAliasValue(key, value) {
  if (typeof value !== 'string' || !value)
    throw new Error(`addAlias: value must be a non-empty string, got "${value}"`)
  if (!/^(\/|https?:\/\/)/.test(value))
    throw new Error(
      `addAlias: value must start with / or https://, got "${value}"`
    )
  let v = value
  while (v.length > 1 && v.endsWith('/')) v = v.slice(0, -1)
  if (isExactAliasKey(key)) {
    if (!v.endsWith('.html'))
      throw new Error(
        `addAlias: exact key "${key}" requires a file value ending with .html, got "${value}"`
      )
  } else if (v.endsWith('.html')) {
    throw new Error(
      `addAlias: prefix key "${key}" requires a directory value (not .html), got "${value}"`
    )
  }
  return v
}

// tables = getAliases() 返回的 { primary, scoped, global }。返回映射后的
// 地址字符串（调用方补 '@'），未命中返回 null。
//
// 前缀键按**首段索引**取候选（不再每次标签解析都全表扫描）：索引挂在表对象上
//（WeakMap），addAlias 走 copy-on-write（表对象换新 → 索引重建）。
const aliasIndexes = new WeakMap()   // table → Map<首段, 键数组>
function aliasIndexOf(table) {
  let idx = aliasIndexes.get(table)
  if (idx) return idx
  idx = new Map()
  for (const key of Object.keys(table)) {
    const seg = key.slice(1).split('/')[0]
    const list = idx.get(seg)
    if (list) list.push(key)
    else idx.set(seg, [key])
  }
  aliasIndexes.set(table, idx)
  return idx
}
export function matchAlias(candidate, tables) {
  if (!tables) return null
  const exactKey = candidate + '.html'
  for (const table of [tables.primary, tables.scoped, tables.global]) {
    if (table && Object.hasOwn(table, exactKey)) return table[exactKey]
  }
  const seg = candidate.slice(1).split('/')[0]
  let best = null
  let bestLen = 0
  for (const table of [tables.primary, tables.scoped, tables.global]) {
    if (!table) continue
    // 候选键 = 与候选首段同段的键（首段索引：WeakMap 挂在表对象上，
    // addAlias 走 copy-on-write → 换表对象即索引重建）
    const keys = aliasIndexOf(table).get(seg) || []
    for (const key of keys) {
      if (isExactAliasKey(key) || key.length <= bestLen) continue
      if (
        candidate === key ||
        (candidate.startsWith(key) && candidate.charCodeAt(key.length) === 47)
      ) {
        best = table[key] + candidate.slice(key.length)
        bestLen = key.length
      }
    }
  }
  return best
}

// ---- ModuleContextManager ----

export class ModuleContextManager {
  constructor() {
    this.modMap = new Map()
    this.moduleMetadata = new Map()
    this.manifests = new ModuleManifests()
    // 版本号待刷新集合：失效（clear / clearScoped）后的模块重建时必须重新探测
    // 版本号；策略记录（scoped / unsafe）不动，仍以首次为准。
    this._staleVersions = new Set()
    this._globalAliases = Object.freeze({})
    // host 特权档（profile 规则表）：优先级最高的 alias 表，仅根模块 env
    // 可经 addPrimaryAlias 注册；clearScoped 不清（与全局层同生命周期）
    this._primaryAliases = Object.freeze({})
    // 槽规则按来源整组替换。不同来源按首次注册顺序叠加，同来源内部保持声明顺序；
    // override/soft 取最后一条有效规则，append 全部挂载。规则 id 不含 config，
    // 因而只改配置不会重挂组件。
    this._slotOverrides = new Map()
    this._slotOverrideHits = new Map()
    this._slotOverrideErrors = new Map()
    this.slotOverrideVersion = Wrap({v: 0})
    // $mod 二级树的全局层（v0.10.1）：模块 proxy 的 root 链终点。各模块
    // $mod 本地无 key 时读/写穿透到 globals——动态回落取代 addWrapper 复制
    this.globals = Wrap({})
    const localePreference = localStorage.getItem('i18n_locale') || 'zh-CN'
    this.sharedLocale = Wrap({
      locale: localePreference,
      resolved: I18n.resolveLocale(localePreference),
      fallback: 'en-US',
    })
    this.initLocaleWatcher()
  }

  initLocaleWatcher() {
    Watch(
      () => this.sharedLocale.locale,
      (locale) => {
        localStorage.setItem('i18n_locale', locale)
        document.documentElement.lang = this.sharedLocale.resolved
      }
    )
    Watch(
      () => this.sharedLocale.resolved,
      (locale) => { document.documentElement.lang = locale }
    )
  }

  /** Explicit host registration; env.js receives a module-bound context. */
  define(key, value, opts = {}) {
    const result = defineProperty(this.globals, key, value, opts)
    recordDefine('$globals', key, opts)
    return result
  }

  clear() {
    const entries = [...this.modMap.values()]
    this.modMap.clear()
    this.manifests.clear()
    // 元数据里的策略记录保留（首次为准）；版本号标记为待刷新：重建时重新探测，
    // 否则会继续用旧版本号请求（CDN 里旧键的内容还在）。
    for (const key of this.moduleMetadata.keys()) this._staleVersions.add(key)
    for (const entry of entries) entry.execution?.retire?.()
    this._globalAliases = Object.freeze({})
    this._primaryAliases = Object.freeze({})
    this._slotOverrides.clear()
    this._slotOverrideHits.clear()
    this._slotOverrideErrors.clear()
    // 保留同一个 Wrap 只 bump 版本：已挂载出口的 watch 登记在旧对象上，
    // 整体替换 Wrap → 旧 watch 永不触发（槽替换此后失效）
    this.slotOverrideVersion.v++
    this.globals = Wrap({})
    defineRegistry.length = 0
  }

  /**
   * clearScoped(prefix) — 按 scoped 前缀失效模块上下文（v0.10.5）：
   * 删除模块记录中「精确等于 prefix 或位于其下」的条目，
   * 使后续 getModule 重建模块上下文。globals/_globalAliases/_primaryAliases/
   * defineRegistry 是全局/host 层，不属于任何 scoped，不在此清理。匹配使用
   * 规范模块根地址。
   * 已存活实例持有的旧 $mod 引用不受
   * 影响（invalidation 语义，非 HMR——组件级 HMR 已定档不做）。
   */
  clearScoped(prefix) {
    const matches = resourceMatcher(prefix)
    const address = (key) =>
      moduleIdentity(key, window.location.origin).root.replace(/\/$/, '')
    for (const [key, entry] of this.modMap) {
      if (matches(address(key))) {
        this.modMap.delete(key)
        entry.execution?.retire?.()
      }
    }
    // 同上：失效模块的版本号标记为待刷新，重建时重新探测当前版本。
    for (const key of this.moduleMetadata.keys())
      if (matches(address(key))) this._staleVersions.add(key)
    this.manifests.clearScoped(prefix)
  }

  preloadTemplate(mod, source) {
    const resources = moduleRecord(mod)?.resources
    if (resources) this.manifests.prepare(resources, source, 'template')
  }

  /**
   * 已知模块里覆盖该地址的最长前缀模块的版本号（根模块覆盖全部地址）。
   * 未知或已失效待重建 → ''（调用方按无版本处理；跨模块时走带随机 `__v` 的引导请求重新学）。
   */
  versionFor(href) {
    let pathname
    try {
      pathname = new URL(href, window.location.origin).pathname
    } catch (_) {
      return ''
    }
    let best = null
    for (const key of this.moduleMetadata.keys()) {
      const hit =
        key === ''
          ? pathname.startsWith('/')
          : pathname === key || pathname.startsWith(key + '/')
      if (hit && (best === null || key.length > best.length)) best = key
    }
    if (best === null || this._staleVersions.has(best)) return ''
    return this.moduleMetadata.get(best)?.version || ''
  }

  async getModule(scoped = '', metadata = null, patch = {}, ancestors = []) {
    const key = normalizeScoped(scoped || '')
    const existing = this.modMap.get(key)
    if (existing) {
      if (ancestors.includes(key))
        throw new Error(
          `Circular module initialization: ${[...ancestors, key].join(' → ')}`
        )
      await existing.ready
      return existing.mod
    }
    return (await this.createModule(key, patch, metadata, ancestors)).mod
  }

  async createModule(
    scoped,
    patch = {},
    meta = null,
    ancestors = []
  ) {
    scoped = normalizeScoped(scoped)
    const entry = { scoped, aliases: Object.create(null) }
    this.modMap.set(scoped, entry)
    // Publish the record before any async work. Pending and ready modules have
    // the same identity, so invalidation only has one registry to remove from.
    // Manifest and the existing env probe start together. A missing hint never
    // adds a serial fallback request to the module initialization critical path.
    this.manifests.load(scoped)
    entry.ready = Promise.resolve().then(async () => {
      try {
        markTimeline('vhtml:module-start', { scoped })
        this.assertCurrent(entry)
        // 策略记录（scoped / unsafe）以首次为准，不随后续响应改写；版本号是
        // 缓存键事实：失效重建（clear / clearScoped）后必须重新探测，否则会继续
        // 用旧版本号请求（CDN 里旧键的内容还在）。
        meta = this.moduleMetadata.get(scoped) || meta
        let envFound
        if (!meta || this._staleVersions.has(scoped)) {
          const identity = moduleIdentity(scoped, window.location.origin)
          const url = identity.root + 'env.js'
          // 引导请求：随机 `__v` + no-cache 保证回源（CDN 忽略其它参数名）——版本号只能从当前响应头学，
          // 命中缓存会学到旧版本号。import() 本身拿不到响应头，所以探测不能省。
          const response = await fetch(bootstrapHref(url), {
            redirect: 'error',
            cache: 'no-cache',
            signal: AbortSignal.timeout(10000),
          })
          try {
            const probed = readModuleMeta(response, url)
            if (!meta) {
              meta = response.headers.has('vhtml-scoped')
                ? probed
                : {
                    ...identity,
                    unsafe: probed.unsafe,
                    version: probed.version,
                  }
            } else if (probed.version) {
              meta = { ...meta, version: probed.version }
            }
            if (!response.ok && response.status !== 404)
              throw new Error(`HTTP ${response.status}: ${url}`)
            envFound = response.ok
            this._staleVersions.delete(scoped)
          } finally {
            response.body?.cancel().catch(() => {})
          }
        }
        this.assertCurrent(entry)
        entry.meta = Object.freeze(meta)
        this.moduleMetadata.set(scoped, entry.meta)
        // $mod.version 统一可用（探测路径与模板响应路径同源），应用自写 URL
        // 也能据此带版本键。
        if (meta.version) patch = { ...patch, version: meta.version }
        const resources = new ModuleResources(meta)
        entry.resources = resources
        if (!meta.unsafe && envFound !== false) {
          this.manifests.prepare(resources, 'env.js', 'env')
        }
        if (meta.unsafe) {
          const { ModuleExecutor } = await import('./execution/module-executor.js')
          entry.execution = await ModuleExecutor.create(resources, patch)
          entry.mod = entry.execution.mod
        } else {
          entry.mod = createModuleContext(
            scoped,
            this.sharedLocale,
            patch,
            (name, args, source) => this.broadcastBusEvent(name, args, source),
            this.globals,
            resources
          )
          entry.execution = new NativeExecutor(resources)
        }
        this.assertCurrent(entry)
        registerModule(entry.mod, entry)
        if (envFound !== false) {
          markTimeline('vhtml:env-start', { scoped })
          await entry.execution.environment(
            entry.mod,
            this.environmentContext(entry, [...ancestors, scoped]),
            envFound
          )
          markTimeline('vhtml:env-ready', { scoped })
        }
        this.assertCurrent(entry)
        markTimeline('vhtml:module-ready', { scoped })
      } catch (error) {
        if (this.modMap.get(scoped) === entry) this.modMap.delete(scoped)
        if (entry.execution?.retire) entry.execution.retire()
        else entry.resources?.dispose()
        throw error
      }
    })
    await entry.ready
    return entry
  }

  assertCurrent(entry) {
    if (this.modMap.get(entry.scoped) !== entry)
      throw new Error('Module initialization invalidated')
  }

  // Each env invocation owns its context across await and nested loads.
  environmentContext(entry, ancestors = [entry.scoped]) {
    const { scoped } = entry
    const globals = this.globals
    return Object.freeze({
      // Native env service guards share the same generation as define and $mod.
      // Isolated env receives its own restricted context in ModuleExecutor.
      globals,
      define: (key, value, options) => {
        this.assertCurrent(entry)
        const result = defineProperty(globals, key, value, options)
        recordDefine('$globals', key, options)
        return result
      },
      loadModule: (subPath) => {
        this.assertCurrent(entry)
        if (typeof subPath !== 'string' || !subPath)
          throw new TypeError('loadModule requires a module path')
        const target = normalizeScoped(
          subPath.startsWith('/') ? subPath : `${scoped}/${subPath}`
        )
        return this.getModule(target, null, {}, ancestors)
      },
      addAlias: (key, url, global = false) => {
        this.assertCurrent(entry)
        this.addAlias(scoped, key, url, global ? 'global' : 'scoped')
      },
      // host 特权档注册口：仅根模块 env（scoped === ''）可用，profile 规则
      // 走此通道（P1b）；子模块 env 调用即抛错，防止 skill 劫持宿主的组件解析
      addPrimaryAlias: (key, url) => {
        this.assertCurrent(entry)
        if (scoped !== '')
          throw new Error('addPrimaryAlias is host-only (root module env)')
        this.addAlias(scoped, key, url, 'primary')
      },
      setPrimaryAliases: (table) => {
        this.assertCurrent(entry)
        if (scoped !== '')
          throw new Error('setPrimaryAliases is host-only (root module env)')
        return this.setPrimaryAliases(table)
      },
      clearPrimaryAliases: () => {
        this.assertCurrent(entry)
        if (scoped !== '')
          throw new Error('clearPrimaryAliases is host-only (root module env)')
        this.clearPrimaryAliases()
      },
      // 槽规则按来源整组替换；空数组注销该来源。组件 URL 始终按平台根解析。
      setSlotOverrides: (source, rules) => {
        this.assertCurrent(entry)
        if (scoped !== '')
          throw new Error('setSlotOverrides is host-only (root module env)')
        return this.setSlotOverrides(source, rules)
      },
      // 槽规则命中与最近挂载错误（只读）：宿主侧 inspect 可见未命中和失败规则。
      slotOverrideHits: () => this.slotOverrideHits(),
      slotOverrideErrors: () => this.slotOverrideErrors(),
      // 组件 ref 单一出口（aic profile 装载层同源用：命中键、落点判定）
      templateRef: (source) => templateRef(source),
      // alias 键/值 + 槽名校验（aic profile 装载层注册契约同源用；
      // 校验不过即抛错——装载层据此把规则判为不生效，不静默吞）
      normalizeAliasKey: (key) => normalizeAliasKey(key),
      normalizeAliasValue: (key, value) => normalizeAliasValue(key, value),
      isValidSlotName: (slot) => isValidSlotName(slot),
    })
  }

  broadcastBusEvent(eventName, args, sourceBus) {
    for (const entry of this.modMap.values()) {
      const bus = entry.mod?.$bus
      if (!bus || bus === sourceBus || typeof bus.emitLocal !== 'function')
        continue
      bus.emitLocal(eventName, ...args)
    }
  }

  setPrimaryAliases(table) {
    if (!table || typeof table !== 'object' || Array.isArray(table))
      throw new Error('setPrimaryAliases: expected an alias table object')
    const next = {}
    // 先完整校验再换表，失败时不留下半张新表。
    for (const [rawKey, rawValue] of Object.entries(table)) {
      const key = normalizeAliasKey(rawKey)
      next[key] = normalizeAliasValue(key, rawValue)
    }
    this._primaryAliases = Object.freeze(next)
    return true
  }

  clearPrimaryAliases() {
    this._primaryAliases = Object.freeze({})
  }

  // tier: 'scoped' | 'global' | 'primary'（优先级递增序见 matchAlias 表档）
  // 写入走 copy-on-write：新表对象 + 冻结（调用方拿到 getAliases() 的表也无法改写
  // 全局档；copy-on-write 同时使 alias 首段索引失效重建）。
  addAlias(scoped, key, value, tier = 'scoped') {
    try {
      key = normalizeAliasKey(key)
      value = normalizeAliasValue(key, value)
    } catch (error) {
      console.warn(`[vhtml] ${error?.message || error}`)
      return false
    }
    if (tier === 'global') {
      this._globalAliases = Object.freeze({...this._globalAliases, [key]: value})
      return true
    }
    if (tier === 'primary') {
      this._primaryAliases = Object.freeze({...this._primaryAliases, [key]: value})
      return true
    }
    if (tier !== 'scoped') throw new Error(`addAlias: unknown tier "${tier}"`)
    const entry = this.modMap.get(scoped)
    if (!entry) throw new Error(`Module is not registered: ${scoped}`)
    entry.aliases = Object.freeze({...entry.aliases, [key]: value})
    return true
  }

  setSlotOverrides(sourceId, rules) {
    if (typeof sourceId !== 'string' || !sourceId.trim())
      throw new Error('setSlotOverrides: source must be a non-empty string')
    if (!Array.isArray(rules))
      throw new Error('setSlotOverrides: rules must be an array')
    const source = sourceId.trim()
    const occurrences = new Map()
    const normalized = rules.map((input) => {
      if (!input || typeof input !== 'object' || Array.isArray(input))
        throw new Error('setSlotOverrides: each rule must be an object')
      const {component, url, mode = 'override', config} = input
      if (typeof component !== 'string' || !component.startsWith('/'))
        throw new Error(`setSlotOverrides: component must be an absolute path, got "${component}"`)
      if (!['override', 'soft', 'append'].includes(mode))
        throw new Error(`setSlotOverrides: mode must be override|soft|append, got "${mode}"`)
      if (typeof url !== 'string' || !url.startsWith('/'))
        throw new Error(`setSlotOverrides: url must be an absolute path, got "${url}"`)
      const slot = input.slot == null ? '' : String(input.slot)
      if (!isValidSlotName(slot))
        throw new Error(`setSlotOverrides: slot name must match /^[a-zA-Z0-9_-]*$/, got "${slot}"`)
      if (config !== undefined && (!config || typeof config !== 'object' || Array.isArray(config)))
        throw new Error('setSlotOverrides: config must be an object')
      const ref = templateRef(component)
      const base = [source, ref, slot, mode, url].join('\n')
      const occurrence = occurrences.get(base) || 0
      occurrences.set(base, occurrence + 1)
      return Object.freeze({
        id: `${base}\n${occurrence}`,
        sourceId: source,
        component: ref,
        slot,
        url,
        source: platformResources().resolve(url).href,
        mode,
        config,
      })
    })
    if (normalized.length) this._slotOverrides.set(source, Object.freeze(normalized))
    else this._slotOverrides.delete(source)
    const alive = new Set(normalized.map((rule) => rule.id))
    for (const [id, row] of this._slotOverrideErrors)
      if (row.sourceId === source && !alive.has(id)) this._slotOverrideErrors.delete(id)
    this.slotOverrideVersion.v++
    return true
  }

  slotOverridesFor(componentRef, slotName) {
    const slot = slotName == null ? '' : String(slotName)
    const out = []
    for (const rules of this._slotOverrides.values())
      for (const rule of rules)
        if (rule.component === componentRef && rule.slot === slot) out.push(rule)
    return out
  }

  markSlotOverrideHit(rule) {
    const current = this._slotOverrideHits.get(rule.id)
    if (current) current.count++
    else this._slotOverrideHits.set(rule.id, {component: rule.component, slot: rule.slot, url: rule.url, count: 1})
  }

  unmarkSlotOverrideHit(rule) {
    const current = this._slotOverrideHits.get(rule.id)
    if (!current) return
    if (--current.count <= 0) this._slotOverrideHits.delete(rule.id)
  }

  // 按规则实例逐条返回当前存活命中（同槽多条规则各自独立，未被挂载的规则不在其中）。
  slotOverrideHits() {
    return Array.from(this._slotOverrideHits.values(), (row) => ({...row}))
  }

  markSlotOverrideError(rule, error) {
    this._slotOverrideErrors.set(rule.id, {
      sourceId: rule.sourceId,
      component: rule.component,
      slot: rule.slot,
      url: rule.url,
      error: error?.message || String(error),
    })
  }

  clearSlotOverrideError(rule) {
    this._slotOverrideErrors.delete(rule.id)
  }

  slotOverrideErrors() {
    return Array.from(this._slotOverrideErrors.values())
  }

  // 三档表原样返回（不合并），优先级判定归 matchAlias。scoped 为 null/undefined
  // 或未注册时 scoped 档为 null（根模块 scoped='' 照常查表）。
  getAliases(scoped) {
    return {
      primary: this._primaryAliases,
      scoped: scoped == null ? null : (this.modMap.get(scoped)?.aliases ?? null),
      global: this._globalAliases,
    }
  }
}

const moduleContextManager = new ModuleContextManager()

export default moduleContextManager
