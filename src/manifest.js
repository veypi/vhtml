/* Optional dependency hints: fetch early, preload only, never execute. */
import {
  moduleIdentity,
  normalizeScoped,
  registerModuleHashes,
  removeModuleHashes,
  resourceMatcher,
  versionedHref,
  withinModule,
} from './resource.js'
import { withImportBust } from './imports.js'
import { markTimeline } from './timeline.js'

const MANIFEST_TIMEOUT = 10000
const MANIFEST_SIZE_LIMIT = 1024 * 1024
export const MANIFEST_PRELOAD_LIMIT = 200

export const manifestStats = {
  requests: 0,
  loaded: 0,
  missing: 0,
  invalid: 0,
  preloaded: 0,
}

if (typeof window !== 'undefined' && window.__vhtml_dev) {
  window.__vhtml_dev.manifest = manifestStats
}

function manifestPath(value, source = false) {
  if (typeof value !== 'string' || !value || value.length > 1024) return false
  if (value.includes('\\') || value.includes('?') || value.includes('#')) return false
  if (value.startsWith('@') || value.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(value)) return false
  return source ? /\.(?:m?js|html)$/.test(value) : /\.m?js$/.test(value)
}

const HASH_VALUE_RE = /^[0-9a-f]{12}$/

function hashPath(value) {
  if (typeof value !== 'string' || !value || value.length > 1024) return false
  if (value.startsWith('/') || value.startsWith('@') || value.startsWith('//')) return false
  if (value.includes('\\') || value.includes('?') || value.includes('#')) return false
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) return false
  return value.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..')
}

function manifestValue(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (value.schema !== undefined && value.schema !== 1) return null
  const input = value.deps
  if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) return null
  const deps = Object.create(null)
  for (const [source, items] of Object.entries(input || {})) {
    if (!manifestPath(source, true) || !Array.isArray(items)) continue
    const valid = [...new Set(items.filter((item) => manifestPath(item)))]
    if (valid.length) deps[source] = valid
  }
  const hashInput = value.hashes
  const hashes = Object.create(null)
  if (hashInput !== undefined && hashInput !== null) {
    if (typeof hashInput !== 'object' || Array.isArray(hashInput)) return null
    for (const [name, hash] of Object.entries(hashInput)) {
      if (hashPath(name) && typeof hash === 'string' && HASH_VALUE_RE.test(hash)) {
        hashes[name] = hash
      }
    }
  }
  return { deps, hashes }
}

// Breadth-first, deterministic and cycle-safe. The entry itself is excluded;
// depth 1 identifies direct imports, which use a different URL rule in setup.
export function manifestClosure(deps, entry, limit = MANIFEST_PRELOAD_LIMIT) {
  const out = []
  const seen = new Set([entry])
  const queue = [{ name: entry, depth: 0 }]
  for (let index = 0; index < queue.length && out.length < limit; index++) {
    const current = queue[index]
    for (const name of deps?.[current.name] || []) {
      if (seen.has(name)) continue
      seen.add(name)
      const item = { name, depth: current.depth + 1 }
      out.push(item)
      queue.push(item)
      if (out.length >= limit) break
    }
  }
  return out
}

function sourceName(resources, source) {
  try {
    const url = new URL(resources.resolve(source).href)
    const root = new URL(resources.meta.root)
    if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return ''
    return decodeURIComponent(url.pathname.slice(root.pathname.length))
  } catch (_) {
    return ''
  }
}

export class ModuleManifests {
  constructor() {
    this.entries = new Map()
    this.links = new Map()
  }

  load(scoped) {
    const key = normalizeScoped(scoped)
    const existing = this.entries.get(key)
    if (existing) return existing.ready
    const entry = {
      ready: null,
      value: null,
      settled: false,
      controller: new AbortController(),
      timer: null,
    }
    this.entries.set(key, entry)
    removeModuleHashes(key)
    entry.timer = setTimeout(() => entry.controller.abort(), MANIFEST_TIMEOUT)
    entry.ready = Promise.resolve().then(async () => {
      manifestStats.requests++
      const url = moduleIdentity(key, window.location.origin).root + 'manifest.json'
      try {
        const response = await fetch(url, {
          redirect: 'error',
          cache: 'no-cache',
          headers: { 'X-No-Fallback': '1' },
          signal: entry.controller.signal,
        })
        if (response.status === 404) {
          manifestStats.missing++
          return
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const length = Number(response.headers.get('content-length') || 0)
        if (length > MANIFEST_SIZE_LIMIT) {
          manifestStats.invalid++
          response.body?.cancel().catch(() => {})
          return
        }
        const text = await response.text()
        if (text.length > MANIFEST_SIZE_LIMIT) {
          manifestStats.invalid++
          return
        }
        let parsed
        try {
          parsed = manifestValue(JSON.parse(text))
        } catch (_) {
          parsed = null
        }
        if (!parsed) {
          manifestStats.invalid++
          return
        }
        entry.value = parsed
        registerModuleHashes(key, parsed.hashes)
        manifestStats.loaded++
        markTimeline('vhtml:manifest-ready', { scoped: key })
      } catch (_) {
        // A hint transport failure is not an application failure. Normal env,
        // template and import discovery remains the only loading authority.
        manifestStats.missing++
      } finally {
        clearTimeout(entry.timer)
        entry.settled = true
      }
    })
    return entry.ready
  }

  prepare(resources, source, kind) {
    if (!resources || resources.meta.unsafe) return
    const scoped = resources.meta.scoped
    const entry = this.entries.get(scoped) || (this.load(scoped), this.entries.get(scoped))
    const run = () => {
      if (this.entries.get(scoped) !== entry || !entry.value) return
      const name = sourceName(resources, source)
      if (!manifestPath(name, true)) return
      let count = 0
      if (kind !== 'template') count += this.preload(resources, name, true)
      for (const item of manifestClosure(entry.value.deps, name)) {
        // env.js is imported natively: its transitive imports use clean URLs.
        // Setup imports pass through importModule: direct edges carry __v and
        // the import epoch; deeper native edges remain clean.
        const versioned = kind === 'template' && item.depth === 1
        count += this.preload(resources, item.name, versioned)
      }
      if (count) {
        manifestStats.preloaded += count
        markTimeline('vhtml:manifest-preload', { scoped, kind, count })
      }
    }
    if (entry.settled) run()
    else entry.ready.then(run)
  }

  preload(resources, name, versioned) {
    if (!manifestPath(name)) return 0
    let href
    try {
      href = resources.resolve(name).href
    } catch (_) {
      return 0
    }
    if (!withinModule(resources, href)) return 0
    let address = href
    if (versioned) {
      address = versionedHref(href) || href
      address = withImportBust(address)
    }
    if (this.links.has(address)) return 0
    const link = document.createElement('link')
    link.rel = 'modulepreload'
    link.href = address
    link.setAttribute('data-vhtml-manifest', resources.meta.scoped || '/')
    this.links.set(address, link)
    link.addEventListener('load', () => link.remove(), { once: true })
    link.addEventListener('error', () => {
      if (this.links.get(address) === link) this.links.delete(address)
      link.remove()
    }, { once: true })
    document.head.appendChild(link)
    return 1
  }

  clear() {
    for (const entry of this.entries.values()) {
      clearTimeout(entry.timer)
      entry.controller.abort()
    }
    this.entries.clear()
    removeModuleHashes()
    for (const link of this.links.values()) link.remove()
    this.links.clear()
  }

  clearScoped(prefix) {
    const matches = resourceMatcher(prefix)
    const address = (key) => moduleIdentity(key, window.location.origin).root.replace(/\/$/, '')
    for (const [key, entry] of this.entries) {
      if (!matches(address(key))) continue
      clearTimeout(entry.timer)
      entry.controller.abort()
      this.entries.delete(key)
      removeModuleHashes(key)
    }
    for (const [url, link] of this.links) {
      if (!matches(url)) continue
      link.remove()
      this.links.delete(url)
    }
  }
}
