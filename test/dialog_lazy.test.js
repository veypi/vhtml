/*
 * dialog_lazy.test.js — v-dialog 懒创建回归
 *
 * 锁定 vhtml-ui 当前 dialog 契约（v0.1.9 起改用原生 <dialog>）：
 * 对话框是组件内的 `<dialog class="v-dialog" v-if="opened">`，不再把 overlay
 * teleport 到 body；打开走 `showModal()`（top layer、焦点圈定、Esc、焦点恢复），
 * 关闭走 `close()`。
 *
 * 行为锁定：
 *   1. 挂载后（未打开）DOM 中不存在 dialog.v-dialog（零 DOM 驻留）
 *   2. visible=true 后 dialog 被编译并 showModal（open 属性），投影内容渲染，body 锁滚动
 *   3. 关闭后 dialog 元素保留（keep-alive）但 open 属性移除，body 滚动恢复；重开无重建
 *   4. 宿主销毁时 dialog 关闭并恢复滚动，宿主移除后 DOM 中不再有 dialog
 *
 * dialog.html 从 vhtml-ui 本地检出读盘（fetch 打桩）；文件不存在则跳过。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { Window } from 'happy-dom'

const DIALOG_PATH = '/Users/veypi/ivec/vhtml-ui/ui/dialog.html'
if (!fs.existsSync(DIALOG_PATH)) {
  console.log('skip: vhtml-ui checkout not found')
  process.exit(0)
}
const dialogHtml = fs.readFileSync(DIALOG_PATH, 'utf8')

const win = new Window({ url: 'http://localhost/' })
for (const key of [
  'Node', 'Element', 'HTMLElement', 'SVGElement',
  'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement',
  'Text', 'Comment', 'DocumentFragment',
  'Event', 'CustomEvent', 'MutationObserver',
  'NodeFilter', 'localStorage', 'getComputedStyle', 'history', 'DOMParser',
]) {
  if (win[key] !== undefined) globalThis[key] = win[key]
}
globalThis.window = win
globalThis.document = win.document
globalThis.requestAnimationFrame = win.requestAnimationFrame.bind(win)
globalThis.cancelAnimationFrame = win.cancelAnimationFrame.bind(win)
globalThis.alert = () => {}
globalThis.prompt = () => ''
globalThis.confirm = () => false

// fetch 打桩：仅供给 /v/dialog.html，其余 404
const fakeHeaders = new Headers()
globalThis.fetch = async (url) => {
  const u = String(url)
  if (u.includes('/v/dialog.html')) {
    return { ok: true, status: 200, headers: fakeHeaders, text: async () => dialogHtml }
  }
  return { ok: false, status: 404, headers: fakeHeaders, text: async () => '' }
}
win.fetch = globalThis.fetch

const { default: VHTML } = await import('../src/index.js')

const flush = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms))
const findDialog = () => document.querySelector('dialog.v-dialog')

test('v-dialog 懒创建：未打开零 DOM，打开后 showModal，关闭保留，销毁清理', async () => {
  const host = document.createElement('div')
  host.innerHTML = `<v-dialog v:visible="show" title="T1"><p class="dlg-content">hello</p></v-dialog>`
  document.body.appendChild(host)
  const app = new VHTML({ target: host, data: { show: false } })
  await app.ready
  await flush()

  // 1) 未打开：DOM 中无 dialog，body 未锁滚动
  assert.equal(findDialog() === null, true, 'closed dialog must not mount <dialog>')
  assert.equal(document.body.style.overflow, '', 'closed dialog must not lock body scroll')

  // 2) 打开：dialog 编译并 showModal（open 属性），投影内容渲染，body 锁滚动
  app._data.show = true
  await flush()
  await flush()
  const dialog = findDialog()
  assert.equal(dialog !== null, true, 'opened dialog must mount <dialog>')
  assert.equal(dialog.hasAttribute('open'), true, 'opened dialog must be modal-open')
  assert.equal(dialog.querySelector('.dlg-content') !== null, true, 'projected slot content rendered')
  assert.equal(dialog.closest('v-dialog') !== null, true, 'dialog stays inside its host component')
  assert.equal(document.body.style.overflow, 'hidden', 'opened dialog locks body scroll')

  // 3) 关闭：元素保留但 open 移除（keep-alive，重开无重建），滚动恢复
  app._data.show = false
  await flush()
  const afterClose = findDialog()
  assert.equal(afterClose === dialog, true, 'closed dialog keeps the same element')
  assert.equal(afterClose.hasAttribute('open'), false, 'closed dialog is not open')
  assert.equal(document.body.style.overflow, '', 'closed dialog restores body scroll')

  // 4) 重开：同一元素再次 showModal
  app._data.show = true
  await flush()
  assert.equal(findDialog() === dialog, true, 'reopened dialog reuses the same element')
  assert.equal(dialog.hasAttribute('open'), true, 'reopened dialog is modal-open again')

  // 5) 销毁宿主：dialog 关闭并恢复滚动；宿主移除后 DOM 中无 dialog
  app._data.show = false
  await flush()
  app.destroy?.()
  await flush()
  assert.equal(findDialog()?.hasAttribute('open') === true, false, 'disposed dialog is closed')
  assert.equal(document.body.style.overflow, '', 'disposed dialog restores body scroll')
  host.remove()
  assert.equal(findDialog() === null, true, 'removed host leaves no dialog in the document')
})
