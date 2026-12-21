/*
 * timeline.js — bounded startup/navigation milestones for diagnostics.
 * Only scalar metadata is recorded; business response objects never belong here.
 */

export const TIMELINE_LIMIT = 512
export const timeline = []

export function markTimeline(name, detail = null) {
  if (typeof name !== 'string' || !name) {
    throw new TypeError('timeline mark requires a non-empty name')
  }
  const clock = globalThis.performance
  const at = clock && typeof clock.now === 'function' ? clock.now() : Date.now()
  const entry = detail ? { ...detail, name, at } : { name, at }
  timeline.push(entry)
  if (timeline.length > TIMELINE_LIMIT) {
    timeline.splice(0, timeline.length - TIMELINE_LIMIT)
  }
  return entry
}
