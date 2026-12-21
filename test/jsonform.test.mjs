import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {
  choicesOf,
  effectiveValue,
  hiddenFieldNames,
  matchesShowIf,
  orderedNames,
  prepareDocument,
  requiredNames,
  routeErrors,
  validateDocument,
  visibleFieldNames,
  widgetOf,
  withDefaults,
} from '../ui/json/form.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const cases = JSON.parse(readFileSync(join(root, 'testdata/jsonform/cases.json'), 'utf8'))

for (const tc of cases) {
  test(`golden: ${tc.name}`, () => {
    const result = validateDocument(tc.schema, tc.input, tc.options || {})
    if (tc.errors) {
      assert.equal(result.valid, false)
      assert.deepEqual(result.errors, tc.errors)
    } else {
      assert.equal(result.valid, true, JSON.stringify(result.errors))
      assert.deepEqual(result.value, tc.expected)
    }
  })
}

test('UI order is explicit and ignores unknown or duplicate names', () => {
  const schema = {properties: {a: {}, b: {}, c: {}}}
  assert.deepEqual(orderedNames(schema, {order: ['c', 'missing', 'c', 'a']}), ['c', 'a', 'b'])
})

test('show_if distinguishes absent values and preserves false zero and empty string', () => {
  const schema = {
    properties: {
      enabled: {type: 'boolean', default: true},
      count: {type: 'integer', default: 1},
      text: {type: 'string', default: 'fallback'},
      missing: {type: ['string', 'null']},
    },
  }
  assert.equal(matchesShowIf({name: 'enabled', equals: false}, schema, {enabled: false}), true)
  assert.equal(matchesShowIf({name: 'count', equals: 0}, schema, {count: 0}), true)
  assert.equal(matchesShowIf({name: 'text', equals: ''}, schema, {text: ''}), true)
  assert.equal(matchesShowIf({name: 'count', equals: '0'}, schema, {count: 0}), false)
  assert.equal(matchesShowIf({name: 'missing', equals: null}, schema, {}), false)
  assert.equal(matchesShowIf({name: 'enabled', equals: true}, schema, {}), true)
})

test('invalid show_if is exposed instead of silently hiding a field', () => {
  assert.throws(() => matchesShowIf({name: 'mode'}, {}, {}), /requires a field name and equals value/)
  assert.throws(() => matchesShowIf({name: 'mode', equals: {}}, {}, {}), /must be a scalar JSON value/)
  assert.throws(() => matchesShowIf({name: 'missing', equals: true}, {}, {}), /unknown show_if field/)
})

test('unsafe property names are rejected before they reach object assignment', () => {
  const schema = {properties: JSON.parse('{"__proto__":{"type":"string"}}')}
  assert.throws(() => orderedNames(schema), /unsafe property name/)
})

test('visibility uses defaults and only removes conditionally hidden fields', () => {
  const schema = {
    properties: {
      mode: {type: 'string', default: 'ws'},
      token: {type: 'string'},
      name: {type: 'string'},
    },
  }
  const ui = {fields: {token: {show_if: {name: 'mode', equals: 'webhook'}}}}
  assert.deepEqual(visibleFieldNames(schema, ui, {}), ['mode', 'name'])
  assert.deepEqual(hiddenFieldNames(schema, ui, {}), ['token'])
  assert.deepEqual(visibleFieldNames(schema, ui, {mode: 'webhook'}), ['mode', 'token', 'name'])
})

test('prepareDocument materializes defaults before removing hidden fields', () => {
  const schema = {
    properties: {
      mode: {type: 'string', default: 'ws'},
      token: {type: 'string', default: 'must-not-leak'},
      enabled: {type: 'boolean', default: false},
    },
  }
  const ui = {fields: {token: {show_if: {name: 'mode', equals: 'webhook'}}}}
  const input = {token: 'old-secret'}
  const output = prepareDocument(schema, ui, input)
  assert.deepEqual(output, {mode: 'ws', enabled: false})
  assert.deepEqual(input, {token: 'old-secret'})
})

test('requiredNames evaluates simple conditional requirements with defaults', () => {
  const schema = {
    properties: {mode: {type: 'string', default: 'webhook'}, token: {type: 'string'}},
    allOf: [{
      if: {properties: {mode: {const: 'webhook'}}, required: ['mode']},
      then: {required: ['token']},
    }],
  }
  assert.deepEqual([...requiredNames(schema, {})], ['token'])
  assert.deepEqual([...requiredNames(schema, {mode: 'ws'})], [])
})

test('widget inference keeps complex values in the JSON editor', () => {
  assert.equal(widgetOf({type: 'boolean'}), 'switch')
  assert.equal(widgetOf({type: 'integer'}), 'number')
  assert.equal(widgetOf({type: 'string', enum: ['a', 'b']}), 'select')
  assert.equal(widgetOf({type: 'object'}), 'json')
  assert.equal(widgetOf({}), 'json')
  assert.equal(widgetOf({type: 'string'}, {widget: 'textarea'}), 'textarea')
  assert.equal(widgetOf({type: 'array', items: {type: 'string', enum: ['a', 'b']}}, {widget: 'checkbox'}), 'checkbox')
  assert.throws(() => widgetOf({type: 'string'}, {widget: 'script'}), /unsupported widget/)
  assert.deepEqual(choicesOf({oneOf: [{const: 'a'}, {const: 'b'}]}), ['a', 'b'])
})

test('browser integer editing rejects unsafe integers explicitly', () => {
  const schema = {type: 'object', properties: {count: {type: 'integer'}}}
  const result = validateDocument(schema, {count: Number.MAX_SAFE_INTEGER + 1})
  assert.equal(result.valid, false)
  assert.deepEqual(result.errors, [{path: '/count', code: 'type'}])
})

test('errors on fields with no control on screen are surfaced instead of dropped', () => {
  const errors = [
    {path: '/name', code: 'minLength'},
    {path: '/multiplier', code: 'additionalProperties'},
    {path: '/nested/deep', code: 'required'},
    {path: '', code: 'type'},
  ]
  const routed = routeErrors(errors, new Set(['name']))
  assert.deepEqual(routed.fields, {name: 'minLength'})
  assert.deepEqual(routed.unrendered, [
    {name: 'multiplier', code: 'additionalProperties'},
    {name: 'nested', code: 'required'},
  ])
  assert.equal(routed.formError, 'type')
  assert.deepEqual(routeErrors([], new Set()), {fields: {}, formError: '', unrendered: []})
})

test('withDefaults returns a deep copy and effectiveValue does not treat empty as absent', () => {
  const schema = {properties: {nested: {type: 'object', properties: {enabled: {type: 'boolean', default: false}}}}}
  const input = {nested: {}}
  const output = withDefaults(schema, input)
  assert.deepEqual(output, {nested: {enabled: false}})
  assert.deepEqual(input, {nested: {}})
  assert.notEqual(output.nested, input.nested)
  assert.deepEqual(effectiveValue(schema, {nested: null}, 'nested'), {exists: true, value: null})
})
