// vmessage 的 top-layer 宿主迁移：宿主 dialog 关闭时，提示层必须迁走，
// 不能跟着原生 dialog 的 display:none 一起消失。
import test from 'node:test'
import assert from 'node:assert/strict'

function fakeElement(tagName) {
  const listeners = new Map()
  const element = {
    tagName,
    parentElement: null,
    isConnected: true,
    children: [],
    appendChild(child) {
      child.parentElement = element
      element.children.push(child)
      return child
    },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(listener)
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener)
    },
    dispatch(type) {
      for (const listener of [...(listeners.get(type) || [])]) listener()
    },
  }
  return element
}

function withDom(elements, run) {
  const previous = globalThis.document
  globalThis.document = {
    body: fakeElement('BODY'),
    querySelectorAll(selector) {
      if (selector !== 'dialog[open]') return []
      return elements.filter(el => el.open)
    },
  }
  try {
    return run()
  } finally {
    globalThis.document = previous
  }
}

test('宿主 dialog 关闭后，提示层迁到 body 而不是跟着隐藏', async () => {
  const { MessageRuntime } = await import('../ui/vmessage.js')
  const runtime = new MessageRuntime()
  const menu = fakeElement('DIALOG')
  menu.open = true
  const node = fakeElement('DIV')

  withDom([menu], () => {
    runtime.mountInTopLayer(node)
    assert.equal(node.parentElement, menu, '提示层先挂进打开的宿主 dialog')
    menu.open = false
    menu.dispatch('close')
    assert.equal(node.parentElement, globalThis.document.body, '宿主关闭后迁回 body')
  })
})

test('宿主关闭后仍有外层 dialog 打开时，迁到外层 dialog', async () => {
  const { MessageRuntime } = await import('../ui/vmessage.js')
  const runtime = new MessageRuntime()
  const outer = fakeElement('DIALOG')
  outer.open = true
  const menu = fakeElement('DIALOG')
  menu.open = true
  const node = fakeElement('DIV')

  withDom([outer, menu], () => {
    runtime.mountInTopLayer(node)
    assert.equal(node.parentElement, menu, '提示层挂进最上层的宿主 dialog')
    menu.open = false
    menu.dispatch('close')
    assert.equal(node.parentElement, outer, '迁到仍在打开的外层 dialog')
  })
})
