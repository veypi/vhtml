import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const html = readFileSync(new URL('../ui/lang.html', import.meta.url), 'utf8')
const setup = html.match(/<script setup>([\s\S]*?)<\/script>/)?.[1] || ''
const mounted = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] || ''

function fixture(preference = 'zh-CN', systemLanguage = 'zh-CN') {
  const state = {
    preference,
    locale: preference === 'system' ? systemLanguage : preference,
  }
  const calls = []
  const watchers = []
  const context = {
    $i18n: {
      getPreference: () => state.preference,
      getLocale: () => state.locale,
      setLocale(value) {
        calls.push(value)
        state.preference = value
        state.locale = value === 'system' ? systemLanguage : value
      },
    },
    $watch(getter, callback) { watchers.push({ getter, callback }) },
  }
  vm.createContext(context)
  vm.runInContext(setup, context)
  vm.runInContext(mounted, context)
  return {
    context,
    calls,
    external(preference, locale) {
      state.preference = preference
      state.locale = locale
      for (const watcher of watchers) watcher.callback(watcher.getter())
    },
  }
}

test('v-lang cycles explicit Chinese, explicit English and follow-device preference', () => {
  const { context, calls } = fixture('zh-CN')
  assert.equal(context.currentPreference, 'zh-CN')
  context.toggleLang()
  assert.equal(context.currentPreference, 'en-US')
  assert.equal(context.currentLang, 'en-US')
  context.toggleLang()
  assert.equal(context.currentPreference, 'system')
  assert.equal(context.currentLang, 'zh-CN')
  assert.match(context.title(), /跟随设备/)
  context.toggleLang()
  assert.equal(context.currentPreference, 'zh-CN')
  assert.deepEqual(calls, ['en-US', 'system', 'zh-CN'])
})

test('system keeps preference and resolved language separate', () => {
  const { context } = fixture('system', 'en-US')
  assert.equal(context.currentPreference, 'system')
  assert.equal(context.currentLang, 'en-US')
  assert.match(context.title(), /Follow device/)
  assert.equal(context.nextPreference(), 'zh-CN')
})

test('external settings synchronize both preference and resolved language watches', () => {
  const { context, external } = fixture('zh-CN')
  external('system', 'en-US')
  assert.equal(context.currentPreference, 'system')
  assert.equal(context.currentLang, 'en-US')
  assert.equal(context.nextPreference(), 'zh-CN')
})

test('follow-device state uses a globe instead of a language text label', () => {
  assert.match(html, /system: currentPreference === 'system'/)
  assert.match(html, /<g class="lang-label label-system">/)
  assert.match(html, /<circle cx="12" cy="12" r="9.2"><\/circle>/)
  assert.match(html, /\.lang-toggle\.system \.ring-bg,[\s\S]*?opacity: 0/)
  assert.match(html, /-webkit-user-select: none/)
  assert.match(html, /user-select: none/)
  assert.doesNotMatch(html, /\.lang-toggle:hover \.lang-label/)
  assert.match(html, /\.lang-toggle:hover \.label-system \{[\s\S]*?fill: none;[\s\S]*?stroke: var\(--v-color-primary\)/)
  assert.doesNotMatch(html, />AUTO</)
  assert.doesNotMatch(html, />文A</)
  assert.match(html, /\.lang-toggle\.system \.label-system/)
  assert.match(setup, /getPreference\(\)/)
  assert.match(setup, /getLocale\(\)/)
})
