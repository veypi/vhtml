import test from 'node:test'
import assert from 'node:assert/strict'
import { Wrap } from '../src/reactive.js'
import { createI18nClass } from '../src/i18n.js'

const I18n = createI18nClass(Wrap)
const resolveLocale = I18n.resolveLocale

async function withSystemLanguage(language, run) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language },
  })
  try {
    await run()
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor)
    else delete globalThis.navigator
  }
}

function fixture(language = 'zh-CN') {
  const shared = Wrap({ locale: 'system', fallback: 'en-US' })
  const first = new I18n(shared)
  const second = new I18n(shared)
  first.load({ 'zh-CN': { hello: '你好' }, 'en-US': { hello: 'Hello' } })
  second.load({ 'zh-CN': { hello: '你好' }, 'en-US': { hello: 'Hello' } })
  return { shared, first, second, language }
}

test('system preference resolves to a real locale for translations and Intl', async () => {
  await withSystemLanguage('zh-CN', () => {
    const { first } = fixture()
    assert.equal(first.getPreference(), 'system')
    assert.equal(first.getLocale(), 'zh-CN')
    assert.equal(first.t('hello'), '你好')
    assert.equal(first.t('hello', { locale: 'system' }), '你好')
    assert.doesNotThrow(() => first.d(new Date('2026-12-05T00:00:00Z')))
    assert.doesNotThrow(() => first.n(1234))
    assert.doesNotThrow(() => first.rtf(1))
  })
  assert.equal(resolveLocale('system', 'en-GB'), 'en-US')
  assert.equal(resolveLocale('system', 'zh-TW'), 'zh-CN')
  assert.equal(resolveLocale('en-US', 'zh-CN'), 'en-US')
})

test('locale subscriptions are shared across modules and same values are no-op', async () => {
  await withSystemLanguage('zh-CN', () => {
    const { first, second } = fixture()
    const events = []
    const off = first.subscribe(state => events.push(state))
    second.setLocale('en-US')
    assert.equal(first.getPreference(), 'en-US')
    assert.equal(first.getLocale(), 'en-US')
    assert.equal(first.t('hello'), 'Hello')
    second.setLocale('en-US')
    assert.deepEqual(events, [{ preference: 'en-US', locale: 'en-US' }])
    off()
    second.setLocale('zh-CN')
    assert.equal(events.length, 1)
    assert.throws(() => first.subscribe(null), /listener/)
  })
})

test('plural forms fall back to .other when .zero / .one are absent', () => {
  const i18n = new I18n(Wrap({ locale: 'zh-CN', fallback: 'en-US' }))
  i18n.load({
    'zh-CN': {
      calls: { one: '{count} 次调用', other: '{count} 次调用' },
      only_other: { other: '{count} 项' },
    },
    'en-US': {
      calls: { one: '{count} call', other: '{count} calls' },
      only_other: { other: '{count} items' },
    },
  })
  assert.equal(i18n.t('calls', { count: 0 }), '0 次调用')
  assert.equal(i18n.t('calls', { count: 1 }), '1 次调用')
  assert.equal(i18n.t('calls', { count: 2 }), '2 次调用')
  assert.equal(i18n.t('only_other', { count: 0 }), '0 项')
  assert.equal(i18n.t('only_other', { count: 1 }), '1 项')
  assert.equal(i18n.t('only_other', { count: 5 }), '5 项')
  assert.equal(i18n.t('only_other', { count: 0, locale: 'en-US' }), '0 items')
})

test('refreshLocale only resolves system and notifies with both values', async () => {
  await withSystemLanguage('zh-CN', () => {
    const { first, second } = fixture()
    const events = []
    first.subscribe(state => events.push(state))
    second.setLocale('en-US')
    second.refreshLocale()
    assert.equal(events.length, 1)
    second.setLocale('system')
    assert.equal(events.at(-1).locale, 'zh-CN')
    globalThis.navigator.language = 'en-US'
    second.refreshLocale()
    assert.equal(first.getPreference(), 'system')
    assert.equal(first.getLocale(), 'en-US')
    assert.deepEqual(events.at(-1), { preference: 'system', locale: 'en-US' })
    second.refreshLocale()
    assert.equal(events.length, 3)
  })
})
