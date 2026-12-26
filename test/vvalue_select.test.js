/*
 * vvalue_select.test.js — 原生 <select v:value> 在 option v-for 异步重建后保持选中值
 */
import { test } from 'node:test'
import assert from 'node:assert'
import { loadSrc, mount, flush } from './harness.js'

await loadSrc()

test('原生 select v:value 在 option v-for 异步整体替换后重放选中值', async () => {
  const { app, host } = await mount(
    `<select v:value="form.choice">
      <option v-for="item in options" :value="item.value">{{ item.label }}</option>
    </select>`,
    {
      form: { choice: 'b' },
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
        { value: 'c', label: 'C' },
      ],
    },
  )
  const select = host.querySelector('select')
  assert.equal(select.value, 'b', '初始回显选中值')

  // 异步拉取后整体替换为新数组（新对象元素 → v-for 行销毁重建 option）
  app._data.options = [
    { value: 'c', label: 'C2' },
    { value: 'b', label: 'B2' },
    { value: 'd', label: 'D2' },
  ]
  await flush()
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.equal(select.value, 'b', 'options 重建后仍保持绑定值，不被重置')

  app._data.form.choice = 'd'
  await flush()
  assert.equal(select.value, 'd', '数据侧后续修改仍同步到 select')

  select.value = 'c'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await flush()
  assert.equal(app._data.form.choice, 'c', '用户 change 仍写回绑定路径')

  app.destroy()
})

test('原生 select v:value 先于异步 option 到达时值不丢失', async () => {
  const { app, host } = await mount(
    `<select v:value="selected">
      <option v-for="item in options" :value="item.value">{{ item.label }}</option>
    </select>`,
    { selected: 'b', options: [] },
  )
  const select = host.querySelector('select')

  await new Promise((resolve) => setTimeout(resolve, 20))
  app._data.options = [
    { value: 'a', label: 'A' },
    { value: 'b', label: 'B' },
  ]
  await flush()
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.equal(select.value, 'b', '异步 options 到达后回显已绑定的值')

  app.destroy()
})

test('原生多选 select v:value 在选项重建与原地增删数组后保持选中项', async () => {
  const { app, host } = await mount(
    `<select multiple v:value="tags">
      <option v-for="item in options" :value="item.value">{{ item.label }}</option>
    </select>`,
    {
      tags: ['a', 'c'],
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
        { value: 'c', label: 'C' },
      ],
    },
  )
  const select = host.querySelector('select')
  const selectedValues = () =>
    [...select.options].filter((option) => option.selected).map((option) => option.value)
  assert.deepEqual(selectedValues(), ['a', 'c'])

  app._data.tags.push('b')
  await flush()
  assert.deepEqual(selectedValues(), ['a', 'b', 'c'], '原地 push 后同步选中')

  app._data.options = [
    { value: 'b', label: 'B2' },
    { value: 'a', label: 'A2' },
    { value: 'd', label: 'D' },
  ]
  await flush()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(selectedValues(), ['b', 'a'], 'options 重建后按绑定数组恢复选中项')

  app.destroy()
})
