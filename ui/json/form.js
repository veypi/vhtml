export const hasOwn = (object, key) => object != null && Object.prototype.hasOwnProperty.call(object, key)
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

export function cloneJSON(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

export function jsonEqual(left, right) {
  if (left === right) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => jsonEqual(item, right[index]))
  }
  if (isObject(left) && isObject(right)) {
    const leftKeys = Object.keys(left)
    const rightKeys = Object.keys(right)
    return leftKeys.length === rightKeys.length && leftKeys.every(key => hasOwn(right, key) && jsonEqual(left[key], right[key]))
  }
  return false
}

export function propertiesOf(schema) {
  return isObject(schema?.properties) ? schema.properties : {}
}

export function uiFor(uiSchema, name) {
  const field = uiSchema?.fields?.[name]
  return isObject(field) ? field : {}
}

export function orderedNames(schema, uiSchema = {}) {
  const properties = propertiesOf(schema)
  const remaining = Object.keys(properties)
  for (const name of remaining) {
    if (['__proto__', 'prototype', 'constructor'].includes(name)) {
      throw new Error(`jsonform: unsafe property name: ${name}`)
    }
  }
  const ordered = []
  if (Array.isArray(uiSchema?.order)) {
    for (const name of uiSchema.order) {
      if (typeof name === 'string' && hasOwn(properties, name) && remaining.includes(name)) {
        ordered.push(name)
        remaining.splice(remaining.indexOf(name), 1)
      }
    }
  }
  return ordered.concat(remaining)
}

export function effectiveValue(schema, value, name) {
  if (isObject(value) && hasOwn(value, name)) return { exists: true, value: value[name] }
  const property = propertiesOf(schema)[name]
  if (isObject(property) && hasOwn(property, 'default')) return { exists: true, value: property.default }
  return { exists: false, value: undefined }
}

export function matchesShowIf(condition, schema, value) {
  if (!isObject(condition) || typeof condition.name !== 'string' || !hasOwn(condition, 'equals')) {
    throw new Error('jsonform: show_if requires a field name and equals value')
  }
  if (condition.equals !== null && !['string', 'number', 'boolean'].includes(typeof condition.equals)) {
    throw new Error('jsonform: show_if equals must be a scalar JSON value')
  }
  if (!hasOwn(propertiesOf(schema), condition.name)) {
    throw new Error(`jsonform: unknown show_if field: ${condition.name}`)
  }
  const actual = effectiveValue(schema, value, condition.name)
  return actual.exists && jsonEqual(actual.value, condition.equals)
}

export function visibleFieldNames(schema, uiSchema = {}, value = {}) {
  return orderedNames(schema, uiSchema).filter(name => {
    const condition = uiFor(uiSchema, name).show_if
    return condition === undefined || matchesShowIf(condition, schema, value)
  })
}

export function hiddenFieldNames(schema, uiSchema = {}, value = {}) {
  const visible = new Set(visibleFieldNames(schema, uiSchema, value))
  return orderedNames(schema, uiSchema).filter(name => !visible.has(name))
}

export function withDefaults(schema, value) {
  const output = cloneJSON(value)
  if (!isObject(output)) return output
  applyDefaults(schema, output)
  return output
}

export function prepareDocument(schema, uiSchema, value) {
  const source = isObject(value) ? value : {}
  const output = withDefaults(schema, source)
  for (const name of hiddenFieldNames(schema, uiSchema, source)) delete output[name]
  return output
}

function applyDefaults(schema, object) {
  const properties = propertiesOf(schema)
  for (const [name, property] of Object.entries(properties)) {
    if (!isObject(property)) continue
    if (!hasOwn(object, name) && hasOwn(property, 'default')) {
      object[name] = cloneJSON(property.default)
    }
    if (isObject(object[name])) applyDefaults(property, object[name])
  }
}

export function choicesOf(property) {
  if (Array.isArray(property?.enum)) return property.enum
  if (hasOwn(property, 'const')) return [property.const]
  if (Array.isArray(property?.oneOf) && property.oneOf.every(item => isObject(item) && hasOwn(item, 'const'))) {
    return property.oneOf.map(item => item.const)
  }
  return null
}

export function widgetOf(property, ui = {}) {
  if (ui.widget !== undefined) {
    const allowed = ['input', 'password', 'textarea', 'select', 'checkbox', 'switch', 'json']
    if (!allowed.includes(ui.widget)) throw new Error(`jsonform: unsupported widget: ${ui.widget}`)
    return ui.widget
  }
  const choices = choicesOf(property)
  if (choices && choices.every(choice => choice === null || ['string', 'number', 'boolean'].includes(typeof choice))) {
    return 'select'
  }
  const types = Array.isArray(property?.type) ? property.type : [property?.type]
  if (types.includes('boolean')) return 'switch'
  if (types.includes('integer') || types.includes('number')) return 'number'
  if (types.includes('object') || types.includes('array') || !property?.type) return 'json'
  if (property?.format === 'email') return 'email'
  if (property?.format === 'uri') return 'url'
  if (property?.format === 'date') return 'date'
  if (property?.format === 'date-time') return 'datetime'
  return 'input'
}

export function requiredNames(schema, value = {}) {
  const required = new Set()
  const collect = (current, conditionValue) => {
    if (!isObject(current)) return
    if (Array.isArray(current.required)) {
      for (const name of current.required) {
        if (typeof name === 'string') required.add(name)
      }
    }
    if (!Array.isArray(current.allOf)) return
    for (const branch of current.allOf) {
      if (!isObject(branch)) continue
      const matched = branch.if === undefined || matchesSchema(branch.if, conditionValue)
      if (matched) collect(branch.then, conditionValue)
      else collect(branch.else, conditionValue)
    }
  }
  collect(schema, withDefaults(schema, value))
  return required
}

function pointer(path, name) {
  return `${path}/${String(name).replaceAll('~', '~0').replaceAll('/', '~1')}`
}

function addError(errors, path, code) {
  errors.push({ path, code })
}

function matchesType(value, type) {
  switch (type) {
    case 'object': return isObject(value)
    case 'array': return Array.isArray(value)
    case 'string': return typeof value === 'string'
    case 'boolean': return typeof value === 'boolean'
    case 'integer': return typeof value === 'number' && Number.isSafeInteger(value)
    case 'number': return typeof value === 'number' && Number.isFinite(value)
    case 'null': return value === null
    default: return true
  }
}

function matchesSchema(schema, value) {
  const errors = []
  validateSchema(schema, value, '', errors)
  return errors.length === 0
}

function validateSchema(schema, value, path, errors) {
  if (schema === true) return
  if (schema === false) {
    addError(errors, path, 'falseSchema')
    return
  }
  if (!isObject(schema)) return

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!types.some(type => matchesType(value, type))) {
      addError(errors, path, 'type')
      return
    }
  }
  if (hasOwn(schema, 'const') && !jsonEqual(value, schema.const)) addError(errors, path, 'const')
  if (Array.isArray(schema.enum) && !schema.enum.some(choice => jsonEqual(value, choice))) {
    addError(errors, path, 'enum')
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    if (schema.minimum !== undefined && value < schema.minimum) addError(errors, path, 'minimum')
    if (schema.maximum !== undefined && value > schema.maximum) addError(errors, path, 'maximum')
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) addError(errors, path, 'exclusiveMinimum')
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) addError(errors, path, 'exclusiveMaximum')
  }

  if (typeof value === 'string') {
    const length = Array.from(value).length
    if (schema.minLength !== undefined && length < schema.minLength) addError(errors, path, 'minLength')
    if (schema.maxLength !== undefined && length > schema.maxLength) addError(errors, path, 'maxLength')
    if (schema.pattern !== undefined && !(new RegExp(schema.pattern).test(value))) addError(errors, path, 'pattern')
  }

  if (isObject(value)) {
    if (Array.isArray(schema.required)) {
      for (const name of schema.required) {
        if (!hasOwn(value, name)) addError(errors, pointer(path, name), 'required')
      }
    }
    const properties = propertiesOf(schema)
    if (schema.additionalProperties === false) {
      for (const name of Object.keys(value)) {
        if (!hasOwn(properties, name)) addError(errors, pointer(path, name), 'additionalProperties')
      }
    }
    for (const [name, property] of Object.entries(properties)) {
      if (hasOwn(value, name)) validateSchema(property, value[name], pointer(path, name), errors)
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) addError(errors, path, 'minItems')
    if (schema.maxItems !== undefined && value.length > schema.maxItems) addError(errors, path, 'maxItems')
    if (schema.items !== undefined) {
      value.forEach((item, index) => validateSchema(schema.items, item, pointer(path, index), errors))
    }
  }

  if (Array.isArray(schema.allOf)) {
    for (const branch of schema.allOf) validateSchema(branch, value, path, errors)
  }
  if (Array.isArray(schema.anyOf) && !schema.anyOf.some(branch => matchesSchema(branch, value))) {
    addError(errors, path, 'anyOf')
  }
  if (Array.isArray(schema.oneOf) && schema.oneOf.filter(branch => matchesSchema(branch, value)).length !== 1) {
    addError(errors, path, 'oneOf')
  }
  if (schema.not !== undefined && matchesSchema(schema.not, value)) addError(errors, path, 'not')
  if (schema.if !== undefined) {
    if (matchesSchema(schema.if, value)) validateSchema(schema.then, value, path, errors)
    else validateSchema(schema.else, value, path, errors)
  }
}

function dedupeAndSort(errors) {
  const seen = new Set()
  return errors.filter(error => {
    const key = `${error.path}\n${error.code}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).sort((left, right) => left.path.localeCompare(right.path) || left.code.localeCompare(right.code))
}

// routeErrors decides where each validation error can be shown: errors on a rendered
// field go to that field, root-level errors to the form, and errors on fields with no
// control on screen (unknown properties, collapsed advanced fields) to `unrendered` —
// they must never disappear silently.
export function routeErrors(errors, renderedNames = new Set()) {
  const fields = {}
  const unrendered = []
  let formError = ''
  for (const error of Array.isArray(errors) ? errors : []) {
    const parts = String(error?.path || '').split('/')
    if (parts.length > 1) {
      const name = parts[1].replaceAll('~1', '/').replaceAll('~0', '~')
      if (renderedNames.has(name)) fields[name] = error.code
      else unrendered.push({ name, code: error.code })
    } else {
      formError = error.code
    }
  }
  return { fields, formError, unrendered }
}

// validateDocument provides immediate browser feedback for the common form
// subset. The Go backend remains the authoritative JSON Schema validator.
export function validateDocument(schema, input, options = {}) {
  const value = cloneJSON(input)
  const errors = []
  if (!isObject(value)) {
    addError(errors, '', 'type')
    return { valid: false, value, errors }
  }
  if (options.materialize_defaults === true) applyDefaults(schema, value)
  validateSchema(schema, value, '', errors)
  const normalized = dedupeAndSort(errors)
  return { valid: normalized.length === 0, value, errors: normalized }
}
