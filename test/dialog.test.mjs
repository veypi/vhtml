import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const html = readFileSync(new URL('../ui/dialog.html', import.meta.url), 'utf8')
const setup = html.match(/<script setup>([\s\S]*?)<\/script>/)[1]
const mounted = html.match(/<script>([\s\S]*?)<\/script>/)[1]

function harness() {
  const timers = []
  const observers = []
  const body = {style: {overflow: ''}}
  const dialog = {
    open: false,
    showModalCalls: 0,
    showModal() {
      this.open = true
      this.showModalCalls++
    },
    close() {
      this.open = false
    },
  }
  const host = {
    dialog: null,
    querySelector(selector) {
      return selector === '.v-dialog' ? host.dialog : null
    },
  }

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.active = false
      observers.push(this)
    }
    observe(target, options) {
      this.target = target
      this.options = options
      this.active = true
    }
    disconnect() {
      this.active = false
    }
    trigger() {
      if (this.active) this.callback([], this)
    }
  }

  const ctx = vm.createContext({
    MutationObserver: FakeMutationObserver,
    document: {body},
    $node: host,
    $emit() {},
    $watch() {},
    $scope: {
      setTimeout(callback) {
        timers.push(callback)
        return timers.length
      },
    },
  })
  ctx.$data = ctx
  vm.runInContext(setup, ctx)
  vm.runInContext(mounted, ctx)

  return {
    ctx,
    body,
    dialog,
    observers,
    flushObsoletePolling() {
      while (timers.length) timers.shift()()
    },
    insertDialog() {
      host.dialog = dialog
    },
    triggerMutations() {
      for (const observer of observers) observer.trigger()
    },
  }
}

test('dialog opens when its DOM arrives after the old 160ms retry window', () => {
  const h = harness()
  h.ctx.visible = true
  h.ctx.openDialog()
  assert.equal(h.ctx.opened, true)

  // 旧实现会在这里耗尽 10 次、每次 16ms 的重试；新实现没有截止期限。
  h.flushObsoletePolling()
  assert.equal(h.dialog.showModalCalls, 0)

  h.insertDialog()
  h.triggerMutations()
  assert.equal(h.dialog.open, true)
  assert.equal(h.dialog.showModalCalls, 1)
  assert.equal(h.body.style.overflow, 'hidden')
  assert.equal(h.ctx.openObserver, null, '节点就位后观察器立即释放')

  h.ctx.visible = false
  h.ctx.closeDialog()
  assert.equal(h.dialog.open, false)
  assert.equal(h.body.style.overflow, '')
})

test('closing before DOM mount cancels the pending observer', () => {
  const h = harness()
  h.ctx.visible = true
  h.ctx.openDialog()
  assert.equal(h.observers.length, 1)
  assert.equal(h.observers[0].active, true)

  h.ctx.visible = false
  h.ctx.closeDialog()
  assert.equal(h.observers[0].active, false)

  h.insertDialog()
  h.triggerMutations()
  assert.equal(h.dialog.open, false)
  assert.equal(h.dialog.showModalCalls, 0)
})
