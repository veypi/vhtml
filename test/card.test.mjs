import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const card = readFileSync(join(root, 'ui/card.html'), 'utf8')

test('empty card header outlet contains no whitespace that defeats :empty', () => {
  assert.match(card, /<vslot name="header" class="v-card-header"><span v-if="title">{{ title }}<\/span><\/vslot>/)
  assert.match(card, /\.v-card-header:empty\s*\{[^}]*display:\s*none/)
})

test('card keeps title, custom header and footer slot contracts', () => {
  assert.match(card, /<span v-if="title">{{ title }}<\/span>/)
  assert.match(card, /<vslot name="header" class="v-card-header">/)
  assert.match(card, /<vslot name="footer" class="v-card-footer"><\/vslot>/)
})
