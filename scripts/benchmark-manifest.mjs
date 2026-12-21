/*
 * Deterministic dependency-discovery benchmark. It measures the algorithm's
 * request waves under a controlled RTT model, not production FCP/LCP.
 *
 * node scripts/benchmark-manifest.mjs --runs=7 --latency=25
 * node scripts/benchmark-manifest.mjs --json
 */
import { performance } from 'node:perf_hooks'
import { setupDom } from '../test/harness.js'

setupDom()
const { manifestClosure } = await import('../src/manifest.js')

const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  if (!arg.startsWith('--')) return [arg, true]
  const body = arg.slice(2)
  const split = body.indexOf('=')
  return split < 0 ? [body, true] : [body.slice(0, split), body.slice(split + 1)]
}))
const runs = Number(args.runs || 7)
const latency = Number(args.latency || 25)
const json = Boolean(args.json)
if (!Number.isInteger(runs) || runs < 1 || !Number.isFinite(latency) || latency < 0) {
  throw new Error('usage: node scripts/benchmark-manifest.mjs [--runs=7] [--latency=25] [--json]')
}

function graphFixture() {
  // 50 modules in ten parallel chains, five dependency levels deep.
  const deps = { 'env.js': [] }
  for (let depth = 0; depth < 5; depth++) {
    for (let branch = 0; branch < 10; branch++) {
      const name = `m${depth}${branch}.js`
      deps[name] = depth < 4 ? [`m${depth + 1}${branch}.js`] : []
      if (depth === 0) deps['env.js'].push(name)
    }
  }
  return deps
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function transport() {
  const state = { requests: 0, active: 0, maxActive: 0 }
  return {
    state,
    async get(_name) {
      state.requests++
      state.active++
      state.maxActive = Math.max(state.maxActive, state.active)
      await delay(latency)
      state.active--
    },
  }
}

async function baseline(deps) {
  const net = transport()
  await net.get('env.js?__vn=probe')
  const loaded = new Map()
  const discover = (name) => {
    if (loaded.has(name)) return loaded.get(name)
    const ready = net.get(name).then(() => Promise.all((deps[name] || []).map(discover)))
    loaded.set(name, ready)
    return ready
  }
  await discover('env.js')
  return net.state
}

async function withManifest(deps) {
  const net = transport()
  await Promise.all([net.get('manifest.json'), net.get('env.js?__vn=probe')])
  const names = ['env.js', ...manifestClosure(deps, 'env.js').map((item) => item.name)]
  await Promise.all(names.map((name) => net.get(name)))
  // Formal imports now reuse the module map; no second network discovery pass.
  return net.state
}

function depthOf(deps, name, visiting = new Set()) {
  if (visiting.has(name)) return 0
  const children = deps[name] || []
  if (!children.length) return 0
  visiting.add(name)
  const depth = 1 + Math.max(...children.map((child) => depthOf(deps, child, visiting)))
  visiting.delete(name)
  return depth
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

async function measure(name, fn, deps) {
  const elapsed = []
  let result
  for (let i = 0; i < runs; i++) {
    const start = performance.now()
    result = await fn(deps)
    elapsed.push(performance.now() - start)
  }
  return {
    mode: name,
    modules: 50,
    requests: result.requests,
    discoveryWaves: name === 'manifest' ? 2 : depthOf(deps, 'env.js') + 2,
    maxInFlight: result.maxActive,
    medianMs: Math.round(median(elapsed) * 100) / 100,
    samplesMs: elapsed.map((value) => Math.round(value * 100) / 100),
  }
}

const deps = graphFixture()
const legacy = await measure('tree', baseline, deps)
const manifest = await measure('manifest', withManifest, deps)
const report = {
  model: {
    runs,
    rttMs: latency,
    note: 'controlled RTT / unlimited concurrency; not a browser FCP or production latency promise',
  },
  results: [legacy, manifest],
  speedup: Math.round((legacy.medianMs / manifest.medianMs) * 100) / 100,
}

if (json) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(`manifest discovery benchmark: ${runs} runs, RTT=${latency}ms, 50 modules`)
  console.log('mode       requests   waves   max-in-flight   median')
  for (const row of report.results) {
    console.log(`${row.mode.padEnd(10)} ${String(row.requests).padStart(8)} ${String(row.discoveryWaves).padStart(7)} ${String(row.maxInFlight).padStart(14)} ${String(row.medianMs.toFixed(2)).padStart(9)}ms`)
  }
  console.log(`speedup: ${report.speedup}x; ${report.model.note}`)
}
