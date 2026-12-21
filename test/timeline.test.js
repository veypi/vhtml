import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setupDom } from './harness.js'

setupDom()
const { TIMELINE_LIMIT, timeline, markTimeline } = await import('../src/timeline.js')
await import('../src/reactive.js')

test('timeline is exposed through the existing dev registry', () => {
  timeline.length = 0
  const entry = markTimeline('vhtml:test', { scoped: '/demo' })

  assert.equal(window.__vhtml_dev.timeline, timeline)
  assert.equal(window.__vhtml_dev.mark, markTimeline)
  assert.equal(entry.name, 'vhtml:test')
  assert.equal(entry.scoped, '/demo')
  assert.equal(typeof entry.at, 'number')
  assert.equal(timeline.length, 1)
})

test('timeline stays bounded and rejects invalid names', () => {
  timeline.length = 0
  for (let i = 0; i < TIMELINE_LIMIT + 3; i++) markTimeline(`vhtml:${i}`)

  assert.equal(timeline.length, TIMELINE_LIMIT)
  assert.equal(timeline[0].name, 'vhtml:3')
  assert.equal(timeline.at(-1).name, `vhtml:${TIMELINE_LIMIT + 2}`)
  assert.throws(() => markTimeline(''), /non-empty name/)
})
