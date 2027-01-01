/*
 * slots.js — vslot 内容投影与宿主组件规则
 */

import { Wrap, Cancel, GenUniqueID } from './reactive.js'
import { Run } from './sandbox.js'
import {
  instanceOf,
  metaOf,
  peekMeta,
  setNodeScope,
  disposeRuntimeSubtree,
} from './component-instance.js'
import { watch } from './runtime-watch.js'
import { getSharedTemplateNodes } from './source-cache.js'
import { whenConnected } from './connection.js'
import moduleContextManager from './module.js'
import { moduleRecord } from './execution/context.js'
import { templateLoader } from './loader.js'
import { templateRef } from './url.js'

function cloneNodes(nodes) {
  return (nodes || []).map((node) => node.cloneNode(true))
}

// 插槽/后备模板源全局共享（只读，渲染时克隆）。
function sharedSlotTemplate(node, removeVslot) {
  const key = node.nodeType === 3
    ? `st:${node.textContent}`
    : `se${removeVslot ? '1' : '0'}:${node.outerHTML}`
  return getSharedTemplateNodes(key, () => {
    const c = node.cloneNode(true)
    if (removeVslot) c.removeAttribute?.('vslot')
    return c
  })
}

function normalizeSlotName(name) {
  return name === undefined || name === null ? '' : String(name)
}

function slotBindingNames(dom) {
  return (dom.getAttribute('vbind') || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

function resolveSlotOwner(dom) {
  const slotOf = dom.getAttribute('vrefof')
  let refDom = dom.closest(`*[vref='${slotOf}']`)
  if (!refDom) return null
  while (true) {
    const parentRef = refDom?.parentNode?.closest?.('*[vref]')
    if (!parentRef) break
    if (parentRef.getAttribute('vref') === slotOf) {
      refDom = parentRef
      continue
    }
    break
  }
  return refDom
}

function createSlotBindingData(dom, outletData, sourceData) {
  const bindAttrs = slotBindingNames(dom)
  if (!bindAttrs.length) return { data: sourceData, cleanup: null }
  // vbind 先落为本地 key，避免 Wrap 的 set 穿透 root 链后误写投影方数据。
  const local = {}
  bindAttrs.forEach((attr) => { local[attr] = outletData[attr] })
  const slotData = Wrap(local, sourceData)
  const scope = instanceOf(dom)?.scope
  const watcherIds = bindAttrs.map((attr) => watch(scope, () => outletData[attr], (value) => {
    slotData[attr] = value
  }))
  return { data: slotData, cleanup: () => watcherIds.forEach((id) => Cancel(id)) }
}

function createOutletState(dom) {
  const state = peekMeta(dom)?.slotOutletState
  if (state) return state
  const nextState = {
    fallbackTemplates: Array.from(dom.childNodes).map((n) => sharedSlotTemplate(n, false)),
    baseKey: '',
    baseNode: null,
    baseEntry: null,
    appendEntries: new Map(),
  }
  dom.replaceChildren()
  metaOf(dom).slotOutletState = nextState
  return nextState
}

function clearChildren(dom) {
  for (const child of Array.from(dom.children)) disposeRuntimeSubtree(child)
  dom.replaceChildren()
}

function releaseRuleStyle(rule) {
  const ref = templateRef(rule.source)
  // 样式按组件 ref 全局共享：还有同 ref 的活实例时绝不能清。
  const alive = Array.from(document.querySelectorAll('[vref]')).some((el) =>
    el.tagName !== 'STYLE' && el.getAttribute('vref') === ref && el.isConnected,
  )
  if (!alive) templateLoader.clearComponentStyles(rule.source)
}

function disposeEntry(entry) {
  if (!entry || entry.disposed) return
  entry.disposed = true
  entry.binding?.cleanup?.()
  if (entry.node) {
    disposeRuntimeSubtree(entry.node)
    entry.node.remove()
  }
  if (entry.rule) {
    moduleContextManager.unmarkSlotOverrideHit(entry.rule)
    releaseRuleStyle(entry.rule)
  }
}

function resetBase(state) {
  if (state.baseEntry) disposeEntry(state.baseEntry)
  else if (state.baseNode) {
    disposeRuntimeSubtree(state.baseNode)
    state.baseNode.remove()
  }
  state.baseNode = null
  state.baseEntry = null
  state.baseKey = ''
}

function renderSlotNodes(dom, templates, data, runtime, ctx) {
  clearChildren(dom)
  dom.append(...cloneNodes(templates))
  const projectedScope = instanceOf(dom)?.scope
  const children = ctx.compileVif(Array.from(dom.childNodes), data, runtime, ctx)
  children.forEach((node) => {
    if (node.nodeType === 1) {
      ctx.ensureBoundary?.(node, data, runtime)
    } else {
      setNodeScope(node, runtime, projectedScope)
    }
    ctx.compileNode(node, data, runtime, ctx, projectedScope)
  })
}

function evaluateSlotName(dom, data, runtime) {
  if (dom.hasAttribute(':name'))
    return normalizeSlotName(Run(dom.getAttribute(':name'), data, runtime))
  return normalizeSlotName(dom.getAttribute('name'))
}

export function createSlotContents(sourceNodes, data, runtime) {
  const slots = Object.create(null)
  sourceNodes.forEach((node) => {
    if (node.nodeType === 3 && !node.textContent.trim()) return
    const slotName = normalizeSlotName(node.getAttribute?.('vslot'))
    const template = sharedSlotTemplate(node, true)
    if (!slots[slotName]) {
      slots[slotName] = {
        id: GenUniqueID(),
        name: slotName,
        templates: [],
        data,
        runtime,
      }
    }
    slots[slotName].templates.push(template)
  })
  return slots
}

function createRuleEntry(dom, outletData, rule) {
  const node = document.createElement('div')
  node.className = 'v-slot-item'
  node.style.display = 'contents'
  node.dataset.slotItem = rule.id
  // sourceData 先 Wrap：即使没有 vbind，后续 config 更新也会传递到子组件。
  const binding = createSlotBindingData(dom, outletData, Wrap({ config: rule.config }))
  for (const name of slotBindingNames(dom)) node.setAttribute(`:${name}`, name)
  if (rule.config !== undefined) node.setAttribute(':config', 'config')
  return {
    rule,
    node,
    binding,
    data: binding.data,
    status: 'new',
    disposed: false,
  }
}

async function mountRuleEntry(entry, outlet, runtime, ctx) {
  const rule = entry.rule
  entry.status = 'loading'
  try {
    await ctx.parseRef(rule.source, entry.node, entry.data, runtime)
    if (entry.disposed) return
    entry.status = 'ready'
    moduleContextManager.clearSlotOverrideError(rule)
    moduleContextManager.markSlotOverrideHit(rule)
  } catch (error) {
    if (entry.disposed) return
    entry.status = 'error'
    // parseRef 已渲染可见错误占位并上报框架错误；这里只保留规则级诊断，
    // 不在每次响应式重算时重复挂载和重复请求。
    moduleContextManager.markSlotOverrideError(rule, error)
  }
}

function ruleEntryKey(rule) {
  return `${rule.id}\n${rule.gen}`
}

function reconcileBase(dom, state, primary, outletData, runtime, ctx) {
  let nextKey = `fallback:${primary.slotName}`
  if (primary.kind === 'projected') nextKey = `projected:${primary.slotName}:${primary.selected.id}`
  else if (primary.kind === 'rule') nextKey = `rule:${ruleEntryKey(primary.rule)}`

  if (state.baseKey === nextKey) {
    if (primary.kind === 'rule' && state.baseEntry) {
      state.baseEntry.rule = primary.rule
      state.baseEntry.data.config = primary.rule.config
    }
    return
  }

  resetBase(state)
  state.baseKey = nextKey
  const node = document.createElement('div')
  node.className = 'v-slot-base'
  node.style.display = 'contents'
  state.baseNode = node
  dom.insertBefore(node, dom.firstChild)

  if (primary.kind === 'rule') {
    const entry = createRuleEntry(dom, outletData, primary.rule)
    // 规则组件直接使用 base 容器，不为它再制造一层无意义 DOM。
    node.replaceWith(entry.node)
    state.baseNode = entry.node
    state.baseEntry = entry
    void mountRuleEntry(entry, dom, runtime, ctx)
    return
  }

  if (primary.kind === 'projected') {
    const binding = createSlotBindingData(dom, outletData, primary.selected.data)
    renderSlotNodes(node, primary.selected.templates, binding.data, primary.selected.runtime, ctx)
    // baseEntry 只用于绑定清理；node 不由 createRuleEntry 提供。
    state.baseEntry = {
      node,
      binding,
      disposed: false,
    }
    return
  }

  renderSlotNodes(node, state.fallbackTemplates, outletData, runtime, ctx)
}

function reconcileAppends(dom, state, rules, outletData, runtime, ctx) {
  const alive = new Set()
  for (const rule of rules) {
    const key = ruleEntryKey(rule)
    alive.add(key)
    let entry = state.appendEntries.get(key)
    if (!entry) {
      entry = createRuleEntry(dom, outletData, rule)
      state.appendEntries.set(key, entry)
      dom.appendChild(entry.node)
      void mountRuleEntry(entry, dom, runtime, ctx)
      continue
    }
    entry.rule = rule
    entry.data.config = rule.config
  }
  for (const [key, entry] of state.appendEntries) {
    if (alive.has(key)) continue
    disposeEntry(entry)
    state.appendEntries.delete(key)
  }
  // appendChild 移动现有节点但不销毁实例；按规则声明顺序统一重排。
  for (const rule of rules) {
    const entry = state.appendEntries.get(ruleEntryKey(rule))
    if (entry) dom.appendChild(entry.node)
  }
}

export function parseSlots(dom, data, runtime, ctx) {
  if (dom.hasAttribute?.('data-vrouter-managed')) {
    ctx.compileAttrs(dom, data, runtime, ctx)
    return dom
  }
  const owner = resolveSlotOwner(dom)
  if (!owner) {
    whenConnected(dom, (node) => {
      if (resolveSlotOwner(node)) parseSlots(node, data, runtime, ctx)
      else console.warn('[vhtml] vslot outlet owner not found after connect:', node)
    })
    return dom
  }

  const state = createOutletState(dom)
  const scope = instanceOf(dom)?.scope
  scope?.addCleanup(() => {
    resetBase(state)
    for (const entry of state.appendEntries.values()) disposeEntry(entry)
    state.appendEntries.clear()
  })

  const hostRef = dom.getAttribute('vrefof') || ''
  const noOverride = !!moduleRecord(runtime)?.meta.unsafe
  watch(scope, () => {
    const slotName = evaluateSlotName(dom, data, runtime)
    const ownerInstance = instanceOf(owner)
    const selected = ownerInstance?.slotContents?.[slotName] || null
    // 版本号建立响应式依赖；规则替换后所有已挂载出口统一重估。
    const ver = moduleContextManager.slotOverrideVersion.v
    const rules = noOverride ? [] : moduleContextManager.slotOverridesFor(hostRef, slotName)
    return { slotName, selected, rules, ver }
  }, ({ slotName, selected, rules }) => {
    const overrides = rules.filter((rule) => rule.mode === 'override')
    const softs = rules.filter((rule) => rule.mode === 'soft')
    const appends = rules.filter((rule) => rule.mode === 'append')
    let primary
    if (overrides.length) {
      primary = { kind: 'rule', rule: overrides[overrides.length - 1], slotName }
    } else if (selected) {
      primary = { kind: 'projected', selected, slotName }
    } else if (softs.length) {
      primary = { kind: 'rule', rule: softs[softs.length - 1], slotName }
    } else {
      primary = { kind: 'fallback', slotName }
    }
    reconcileBase(dom, state, primary, data, runtime, ctx)
    reconcileAppends(dom, state, appends, data, runtime, ctx)
  })
  ctx.compileAttrs(dom, data, runtime, ctx)
  return dom
}
