# vhtml 官方组件文档

vhtml 官方 UI 组件库。组件通过 kebab-case 标签直接引用，例如 `<v-btn>` 对应 `/btn.html`，
`<v-input>` 对应 `/input.html`。明暗主题、状态反馈与中英文入口由全库统一提供。

## 快速开始

```html
<v-btn @click="save">保存</v-btn>
<v-btn variant="outline">取消</v-btn>
<v-input v:value="name" label="名称" placeholder="请输入名称"></v-input>
<v-card title="基本信息">内容</v-card>
```

```js
$message.success('已保存')
const confirmed = await $message.confirm('确认删除？')
$theme.set('dark') // light / dark / auto
```

**规则**：优先复用下方组件，不重复实现同功能控件；`v:value` 只接受静态属性路径；消息反馈、
确认和输入弹窗统一走 `$message`。每个组件章节给出真实 Props、Events、Slots 与代码示例。

AI 在平台上可直接用云端指令 `curl /v/README.md` 查询本文档（`exec _host=cloud`），并可与 `grep` / `head` / `tail` 组合，只读取目标组件章节。

## 组件导航

| 分类 | 组件 |
| --- | --- |
| 操作与展示 | [Button](#button-按钮) · [Card](#card-卡片) · [Tag](#tag-标签) · [Badge](#badge-徽标) · [Avatar](#avatar-头像) |
| 数据输入 | [Input](#input-输入框) · [Form](#form-表单) · [JSON Form](#json-form-表单) |
| 状态反馈 | [Alert](#alert-警告提示) · [Spinner](#spinner-加载) · [Skeleton](#skeleton-骨架屏) · [Empty](#empty-空状态) · [$message](#message-全局消息) |
| 导航与结构 | [Tabs](#tabs-标签页) · [Sidebar](#sidebar-侧边栏) · [Breadcrumb](#breadcrumb-面包屑) · [Pagination](#pagination-分页) · [Tree](#tree-树形组件) |
| 浮层与弹窗 | [Tooltip](#tooltip-文字提示) · [Popover](#popover-气泡卡片) · [Dialog](#dialog-对话框) · [Dropdown](#dropdown-下拉菜单) |
| 系统能力 | [Theme](#theme-主题切换) · [Lang](#lang-语言切换) · [$message](#message-全局消息) |

## 事件约定

vhtml 有两类事件，**父组件拿参数的方式不一样**：

| 事件类型 | 例子 | 父组件怎么拿参数 |
| --- | --- | --- |
| 原生 DOM 事件 | `click`、`input`、`change`、`keyup` | 框架注入 `$event`（事件对象） |
| 组件自定义事件（组件内 `$emit`） | `update`、`v-focus`、`v-blur` | **没有 `$event`**：payload 由回调参数传入 |

自定义事件的 payload 必须用形参接：

```html
<!-- 错：$event 只在原生事件里存在，自定义事件里是 undefined -->
<v-input @update="onChange($event)"></v-input>

<!-- 对：用箭头函数形参接收 payload -->
<v-input @update="value => onChange(value)"></v-input>

<!-- 也对：直接把处理函数交给事件，payload 原样传入 -->
<v-input @update="onChange"></v-input>
```

组件里 `$emit('update', value)` 时，父组件的 `@update="onChange"` 相当于调用 `onChange(value)`。
自定义事件名不能与 DOM 内置事件同名（`change` / `input` / `click` 等），否则会被当成原生监听器挂上，框架会直接抛错。

## Button 按钮

常用的操作按钮，支持多种变体、尺寸和图标。

### 基础用法

```html
<v-btn variant="default" size="md" color="primary">按钮</v-btn>
<v-btn variant="outline" color="danger">删除</v-btn>
<v-btn variant="ghost" color="success">完成</v-btn>
```

### 带图标的按钮

```html
<v-btn>
  <svg>...</svg>
  带图标
</v-btn>

<v-btn icon variant="outline">
  <svg>...</svg>
</v-btn>
```

### 圆角按钮

```html
<v-btn round>圆角按钮</v-btn>
<v-btn icon round>
  <svg>...</svg>
</v-btn>
```

### 颜色主题

支持语义化颜色名和自定义颜色值。

```html
<!-- 语义颜色 -->
<v-btn color="primary">主要</v-btn>
<v-btn color="secondary">次要</v-btn>
<v-btn color="success">成功</v-btn>
<v-btn color="danger">危险</v-btn>
<v-btn color="warning">警告</v-btn>
<v-btn color="info">信息</v-btn>

<!-- 配合变体使用 -->
<v-btn color="danger" variant="outline">删除</v-btn>
<v-btn color="success" variant="ghost">完成</v-btn>

<!-- 自定义颜色 (Hex/RGB) -->
<v-btn color="#8a2be2">紫色按钮</v-btn>
<v-btn color="rgba(255, 99, 71, 0.8)">番茄红</v-btn>
```

### 异步加载

`:click` 处理函数返回 Promise 时，按钮自动进入 loading 状态直到完成。

```html
<v-btn :click="asyncSave">保存</v-btn>

<script setup>
  asyncSave = () => fetch('/api/save', { method: 'POST' })
</script>
```

### Props

| 参数     | 说明                                        | 类型     | 可选值                                                                 | 默认值    |
| -------- | ------------------------------------------- | -------- | ---------------------------------------------------------------------- | --------- |
| variant  | 按钮变体样式                                | String   | default / outline / ghost                                              | default   |
| size     | 按钮尺寸                                    | String   | xxs / xs / sm / md / lg / xl / xxl                                     | md        |
| color    | 按钮颜色                                    | String   | primary / secondary / success / danger / warning / info / 自定义颜色值 | primary   |
| icon     | 是否为图标按钮（宽高相等）                  | Boolean  | -                                                                      | false     |
| type     | 原生 button 的 type 属性                    | String   | button / submit / reset                                                | button    |
| round    | 是否为全圆角按钮                            | Boolean  | -                                                                      | false     |
| block    | 是否为块级元素                              | Boolean  | -                                                                      | false     |
| disabled | 是否禁用                                    | Boolean  | -                                                                      | false     |
| loading  | 是否加载中                                  | Boolean  | -                                                                      | false     |
| click    | 点击回调，若返回 Promise 则自动显示 loading | Function | -                                                                      | null      |

> **注意**：`:click` 与 `@click` 的区别 —— `:click` 传递函数给组件内部处理（支持异步 loading），`@click` 是原生事件绑定。推荐使用 `:click` 传递点击处理函数。

### Slots

| 插槽名 | 说明         |
| ------ | ------------ |
| -      | 按钮内容     |

## Input 输入框

统一的输入组件，支持 text、password、number 等基础类型，以及 select、checkbox、radio、switch、slider、range、file 等复合类型。基础输入通过 `opts.autocomplete` 开启浏览器自动填充；用户交互后按 `:user-invalid` / `:user-valid` 显示原生校验状态，textarea 按 `opts.rows`（默认 3）显示行数并支持纵向拖拽调整，长单行文本受容器宽度约束自动折行。

### 基础用法 (Text/Password/Number/Textarea)

```html
<v-input type="text" v:value="textVal" label="用户名" placeholder="请输入用户名"></v-input>

<v-input type="password" v:value="passVal" label="密码" placeholder="请输入密码"></v-input>

<v-input type="number" v:value="numVal" label="年龄" placeholder="请输入年龄"></v-input>

<v-input type="textarea" v:value="bioVal" label="备注" placeholder="请输入备注" :opts="{rows: 3}"></v-input>
```

### Select 选择器

```html
<v-input
  type="select"
  v:value="selectVal"
  label="选择城市"
  placeholder="请选择"
  :opts="{options: [{label: 'Beijing', value: 'bj'}, {label: 'Shanghai', value: 'sh'}]}"
></v-input>
```

### Checkbox / Radio

```html
<!-- 单个复选框 (Boolean) -->
<v-input type="checkbox" v:value="checked" placeholder="同意协议"></v-input>

<!-- 复选框组 (Array) -->
<v-input
  type="checkbox"
  v:value="selectedHobbies"
  label="兴趣爱好"
  :opts="{options: [{label: 'Reading', value: 'read'}, {label: 'Gaming', value: 'game'}]}"
></v-input>

<!-- 单选组 -->
<v-input
  type="radio"
  v:value="gender"
  label="性别"
  :opts="{options: [{label: 'Male', value: 'm'}, {label: 'Female', value: 'f'}]}"
></v-input>
```

### Switch 开关

```html
<v-input type="switch" v:value="notification" placeholder="开启通知"></v-input>
```

### Date / Time

```html
<v-input type="date" v:value="dateStr" label="出生日期"></v-input>
<v-input type="datetime" v:value="datetimeStr" label="会议时间"></v-input>
<v-input type="time" v:value="timeStr" label="提醒时间"></v-input>
```

### Slider / Range

```html
<v-input type="slider" v:value="sliderVal" :opts="{min: 0, max: 100, step: 1, showValue: true}"></v-input>

<v-input type="range" v:value="rangeVal" :opts="{min: 0, max: 100, step: 1, showValue: true}"></v-input>
<!-- rangeVal 为数组，如 [20, 80] -->
```

### File 上传

```html
<!-- 自动上传 -->
<v-input
  type="file"
  v:value="fileList"
  :opts="{multiple: true, autoUpload: true, uploader: myUploaderFunc}"
></v-input>

<!-- 手动上传 -->
<v-input
  type="file"
  placeholder="请选择文件"
  :opts="{autoUpload: false, uploader: myUploaderFunc}"
></v-input>

<!-- 自定义触发器（如头像上传） -->
<v-input
  type="file"
  v:value="avatarVal"
  noborder
  :opts="{autoUpload: true, showList: false, accept: 'image/*', uploader: myUploaderFunc}"
>
  <div vslot="trigger" class="avatar-box" :style="{backgroundImage: avatarVal?.[0]?.url ? 'url(' + avatarVal[0].url + ')' : 'none'}">
    <span v-if="!avatarVal || !avatarVal[0]">+</span>
  </div>
</v-input>

<script setup>
  myUploaderFunc = (file, onProgress) => {
    return new Promise((resolve, reject) => {
      // onProgress(50)  更新上传进度
      resolve("https://...")
    })
  }
</script>
```

### 校验

```html
<!-- 必填 -->
<v-input type="text" v:value="name" required placeholder="必须填写"></v-input>

<!-- 正则校验 -->
<v-input type="text" v:value="email" :validate="/^[\w-]+@[\w-]+\.\w+$/" placeholder="example@mail.com"></v-input>

<!-- 函数校验（返回 true 通过，返回字符串为错误信息） -->
<v-input type="text" v:value="val" :validate="(v) => v.length >= 3 ? true : '至少3个字符'"></v-input>
```

### Props

| 参数        | 说明                                                      | 类型               | 默认值 |
| ----------- | --------------------------------------------------------- | ------------------ | ------ |
| type        | 输入类型                                                  | String             | text   |
| value       | 绑定值（支持 v:value 双向绑定）                           | Any                | -      |
| label       | 标签文本                                                  | String             | -      |
| name        | 原生 name 属性                                            | String             | -      |
| placeholder | 占位符（switch / 单个 checkbox 时作为说明文字）           | String             | -      |
| disabled    | 是否禁用                                                  | Boolean            | false  |
| readonly    | 是否只读（仅基础类型）                                    | Boolean            | false  |
| required    | 是否必填                                                  | Boolean            | false  |
| noborder    | 是否隐藏边框                                              | Boolean            | false  |
| validate    | 校验规则（正则表达式、正则字符串或函数）                  | RegExp / String / Function | - |
| opts        | 类型特定的额外配置项                                      | Object             | {}     |

### Opts 配置

- **textarea**: `{rows: 3}` — 行数
- **select / checkbox / radio**: `{options: [{label, value}]}` 或字符串数组
- **slider / range**: `{min, max, step, showValue}`
- **file**:
  - `accept`: 文件类型限制，如 `"image/*"` 或 `".jpg,.png"`
  - `multiple`: 是否多选（默认 false）
  - `uploader`: 上传函数 `(file, onProgress) => Promise<url>`
  - `autoUpload`: 是否自动上传（默认 true）
  - `showList`: 是否显示默认的文件列表（默认 true）

### Events

| 事件名  | 说明                        | 回调参数 |
| ------- | --------------------------- | -------- |
| update  | 值变化时触发（v:value 绑定）| value    |
| v-focus | 聚焦时触发                  | event    |
| v-blur  | 失焦时触发                  | event    |

以上都是自定义事件：**父组件里没有 `$event`**，payload 用形参接（见 [事件约定](#事件约定)）。

### Slots

| 插槽名  | 说明                                         |
| ------- | -------------------------------------------- |
| trigger | 自定义文件选择触发器（仅 type="file" 时有效）|

## Form 表单

配置驱动的表单生成器：按字段配置渲染一组 `<v-input>`，内置栅格布局、聚合校验（提交时逐字段校验，全部通过才触发 submit）与重置快照。

### 基础用法

```html
<v-form :items="formItems" v:data="formData" :cols="2" @v-submit="onSubmit" @v-reset="onReset"></v-form>

<script setup>
  formData = { username: "", role: "user" }

  formItems = [
    { name: "username", label: "用户名", required: true },
    { name: "role", type: "select", label: "角色", opts: { options: [{ label: "用户", value: "user" }, { label: "管理员", value: "admin" }] } },
    { name: "bio", type: "textarea", label: "简介", full: true },
  ]

  onSubmit = (data) => { console.log(data) }
  onReset = () => { console.log("已重置") }
</script>
```

### Props

| 参数     | 说明                                   | 类型    | 默认值 |
| -------- | -------------------------------------- | ------- | ------ |
| items    | 字段配置列表                           | Array   | []     |
| data     | 表单数据对象（支持 v:data 双向绑定）   | Object  | {}     |
| cols     | 栅格列数                               | Number  | 1      |
| disabled | 整体禁用                               | Boolean | false  |

字段配置项（与 Input props 一致）：`name`、`type`、`label`、`placeholder`、`required`、`disabled`、`readonly`、`noborder`、`validate`、`opts`。

布局控制：`span`（占据栅格列数）、`full`（占满整行）。

### Events

| 事件名 | 说明                             | 回调参数 |
| ------ | -------------------------------- | -------- |
| v-submit | 聚合校验全部通过后触发           | data     |
| v-reset  | 重置（恢复初始快照并清空错误态） | -        |

### Slots

| 插槽名  | 说明                                   |
| ------- | -------------------------------------- |
| actions | 操作按钮区（默认渲染提交/重置按钮）    |

## JSON Form 表单

根据**标准 JSON Schema 2020-12** 编辑一个 JSON 对象；可选 UI Schema 只负责控件、顺序和条件展示。
后端可复用 `github.com/veypi/vhtml/jsonform` 做权威校验，前端只提供即时基础校验。

### 基础用法

```html
<v-json-form ref="form" :schema="schema" :ui-schema="uiSchema" v:value="value"></v-json-form>
<v-btn @click="save">保存</v-btn>

<script setup>
  value = {}
  schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      mode: { type: "string", title: "接入模式", default: "ws", enum: ["ws", "webhook"] },
      token: { type: "string", title: "事件令牌", writeOnly: true },
      max_text_len: { type: "integer", default: 2000, minimum: 1 },
    },
    allOf: [{
      if: { properties: { mode: { const: "webhook" } }, required: ["mode"] },
      then: { required: ["token"] },
    }],
  }
  uiSchema = {
    order: ["mode", "token", "max_text_len"],
    fields: {
      mode: { widget: "select", option_labels: { ws: "长连接", webhook: "Webhook" } },
      token: { show_if: { name: "mode", equals: "webhook" } },
      max_text_len: { advanced: true },
    },
  }

  save = () => {
    const result = $refs.form.$data.validate()
    if (!result.valid) return
    // 将 result.value 交给业务 API；后端仍须执行权威校验。
  }
</script>
```

未提供 UI Schema 时，boolean 使用 switch，enum 使用 select，integer/number 使用数字输入框，
object/array/未声明类型使用 JSON 编辑器，其余 string 使用普通输入框。

### Props

| 参数 | 说明 | 类型 | 默认值 |
| --- | --- | --- | --- |
| schema | 自包含的 JSON Schema 2020-12 对象声明 | Object | - |
| ui-schema | 可选展示声明 | Object | {} |
| value | JSON 对象，支持 `v:value` | Object | {} |
| readonly | 整体只读；字段标准 `readOnly` 同样生效 | Boolean | false |
| disabled | 整体禁用 | Boolean | false |

UI Schema 支持 `order` 和 `fields`；字段项支持 `widget`、`placeholder`、`option_labels`、
`show_if`、`group`、`advanced`、`rows`、`title_key`、`description_key`。数组字符串/数字枚举可显式
使用 `widget: "checkbox"`，其选项声明在标准 `items.enum` 中。
动态翻译 key 由业务方提供，建议使用 `_` 前缀避免 i18n 扫描误判。

### Events

| 事件名 | 说明 | 回调参数 |
| --- | --- | --- |
| v-update | 字段值或规范结果更新；用于无法使用静态 `v:value` 路径的动态分组 | value |

### Methods

`validate()` 返回 `{valid, value, errors}`。它物化默认值、移除条件隐藏字段并执行基础校验；
仅当 `valid=true` 时更新绑定值。JSON 草稿非法或字段校验失败时不会生成可保存结果。

### 后端

```go
form, err := jsonform.Compile(jsonform.Schema(schema))
if err != nil { /* Schema 在注册或加载时暴露错误 */ }
value, err := form.Parse(input, jsonform.ParseOptions{MaterializeDefaults: true})
```

`Parse` 深拷贝输入，数字使用 `json.Number`；`Validate` 只校验且不改值。后端不读取 UI Schema，
不做字符串/数字/布尔之间的隐式转换。额外字段由标准 `additionalProperties` 控制。
前端 integer 编辑仅接受 JS 安全整数；后端仍按标准支持任意精度 JSON integer。
组件已物化默认值并移除隐藏字段时，后端使用 `Validate` 或 `Parse(..., MaterializeDefaults:false)`，
避免把隐藏字段的默认值重新补回。

### 语义边界

- `required` 只检查缺席；`false`、`0`、`""` 都是实际值，`null` 是否合法由 `type` 决定。
- 默认值只补缺席字段；前端提交时物化，后端由调用方决定是否物化。
- `show_if` 只控制显示，条件必填使用标准 `if/then`；后端不根据 UI 条件删值。
- `writeOnly` 只是标准注解，不构成安全边界；密钥不读回、加密、轮换和留空不变由业务层负责。
- 远程 `$ref` 被后端拒绝；标题、说明和选项文案始终按纯文本渲染。

## Card 卡片

通用内容容器，支持头部、底部插槽与阴影模式。`header` 插槽优先于 `title`；两者都没有时不渲染头部区域。

### 基础用法

```html
<v-card title="简单卡片">卡片内容</v-card>

<v-card>
  <div vslot="header">自定义头部</div>
  卡片内容
  <div vslot="footer">底部区域</div>
</v-card>
```

### Props

| 参数     | 说明             | 类型    | 可选值                  | 默认值 |
| -------- | ---------------- | ------- | ----------------------- | ------ |
| title    | 标题（便捷头部） | String  | -                       | ''     |
| shadow   | 阴影显示时机     | String  | always / hover / never  | hover  |
| bordered | 是否显示边框     | Boolean | -                       | true   |

### Slots

| 插槽名 | 说明     |
| ------ | -------- |
| header | 头部区域 |
| -      | 主体内容 |
| footer | 底部区域 |

## Tag 标签

用于标记和分类的小型标签。

### 基础用法

```html
<v-tag color="primary">Primary</v-tag>
<v-tag variant="filled" color="success">Success</v-tag>
<v-tag variant="outline" color="danger">Danger</v-tag>
<v-tag closable @v-close="onClose">可关闭</v-tag>
```

### Props

| 参数     | 说明         | 类型    | 可选值                                                | 默认值  |
| -------- | ------------ | ------- | ----------------------------------------------------- | ------- |
| color    | 颜色         | String  | default / primary / success / warning / danger / info / 自定义色值 | default |
| variant  | 变体         | String  | light / filled / outline                              | light   |
| size     | 尺寸         | String  | sm / md / lg                                          | md      |
| closable | 是否可关闭   | Boolean | -                                                     | false   |
| round    | 是否圆角胶囊 | Boolean | -                                                     | false   |

### Events

| 事件名 | 说明         |
| ------ | ------------ |
| v-close | 点击关闭按钮 |

### Slots

| 插槽名 | 说明     |
| ------ | -------- |
| -      | 标签内容 |

## Alert 警告提示

页面内警告提示条，四种语义类型。

### 基础用法

```html
<v-alert type="info" title="信息" description="这是一条普通信息"></v-alert>
<v-alert type="success" title="成功" description="操作已完成"></v-alert>
<v-alert type="warning" title="警告" description="请注意检查"></v-alert>
<v-alert type="danger" title="错误" description="操作失败"></v-alert>
<v-alert type="danger" title="错误" closable @v-close="onClose">自定义描述内容</v-alert>
```

### Props

| 参数        | 说明     | 类型    | 可选值                             | 默认值 |
| ----------- | -------- | ------- | ---------------------------------- | ------ |
| type        | 类型     | String  | info / success / warning / danger  | info   |
| title       | 标题     | String  | -                                  | ''     |
| description | 描述文字 | String  | -                                  | ''     |
| closable    | 可关闭   | Boolean | -                                  | false  |

### Events

| 事件名 | 说明           |
| ------ | -------------- |
| v-close | 点击关闭按钮时 |

### Slots

| 插槽名 | 说明                 |
| ------ | -------------------- |
| icon   | 自定义图标           |
| -      | 描述内容（默认插槽） |

## Spinner 加载

加载状态指示器。

### 基础用法

```html
<v-spinner></v-spinner>
<v-spinner size="lg" color="var(--v-color-success)" text="加载中..."></v-spinner>
<v-spinner :size="40" color="#8a2be2"></v-spinner>
```

### Props

| 参数  | 说明 | 类型           | 可选值                    | 默认值  |
| ----- | ---- | -------------- | ------------------------- | ------- |
| size  | 尺寸 | String / Number | sm / md / lg / px 数值    | md      |
| color | 颜色 | String         | 任意 CSS 色值             | primary |
| text  | 文案 | String         | -                         | ''      |

## Empty 空状态

空数据占位组件，内置 SVG 插画。

### 基础用法

```html
<v-empty></v-empty>
<v-empty description="没有找到相关结果">
  <v-btn size="sm" variant="outline">重置筛选</v-btn>
</v-empty>
```

### Props

| 参数        | 说明           | 类型   | 默认值              |
| ----------- | -------------- | ------ | ------------------- |
| description | 描述文字       | String | $t('empty.noData')  |
| image       | 自定义图片地址 | String | ''（使用内置插画）  |

### Slots

| 插槽名 | 说明           |
| ------ | -------------- |
| image  | 自定义插画区域 |
| -      | 底部操作区     |

## Tooltip 文字提示

悬停或点击触发的气泡提示。支持原生 Popover + Anchor Positioning 时使用 top-layer 和碰撞翻转，并保留 hover delay 与旧浏览器回退。

### 基础用法

```html
<v-tooltip content="提示文字" placement="top">
  <v-btn>Hover</v-btn>
</v-tooltip>

<v-tooltip content="点击切换" trigger="click">
  <v-btn>点击</v-btn>
</v-tooltip>
```

### Props

| 参数      | 说明     | 类型   | 可选值                        | 默认值 |
| --------- | -------- | ------ | ----------------------------- | ------ |
| content   | 提示内容 | String | -                             | ''     |
| placement | 出现方向 | String | top / bottom / left / right   | top    |
| trigger   | 触发方式 | String | hover / click                 | hover  |
| delay     | 悬停延迟 | Number | ms                            | 100    |

### Slots

| 插槽名 | 说明       |
| ------ | ---------- |
| -      | 触发元素   |

## Table 表格

数据表格，支持自定义单元格、条纹、边框、加载与空状态。

### 基础用法

```html
<v-table :columns="columns" :data="tableData" striped></v-table>

<script setup>
  columns = [
    { key: "name", label: "姓名" },
    { key: "role", label: "角色", width: "200px" },
    { key: "status", label: "状态", align: "center" },
  ]
  tableData = [{ name: "Alice", role: "Developer", status: "active" }]
</script>
```

### 自定义单元格

`cell` 插槽通过 `vbind` 暴露 `row` 与 `col`：

```html
<v-table :columns="columns" :data="tableData">
  <div vslot="cell">
    <div v-if="col.key === 'status'">
      <v-tag color="success">在职</v-tag>
    </div>
    <span v-else>{{ row[col.key] }}</span>
  </div>
</v-table>
```

### Props

| 参数      | 说明                            | 类型    | 默认值   |
| --------- | ------------------------------- | ------- | -------- |
| columns   | 列配置 [{key, label, width, align}] | Array | []       |
| data      | 行数据                          | Array   | []       |
| striped   | 斑马纹                          | Boolean | false    |
| bordered  | 边框                            | Boolean | false    |
| loading   | 加载中                          | Boolean | false    |
| emptyText | 空态文案                        | String  | 暂无数据 |

### Slots

| 插槽名 | 说明                         | 绑定          |
| ------ | ---------------------------- | ------------- |
| cell   | 自定义单元格内容             | row, col      |

## Pagination 分页

分页导航，支持省略与总数显示。

### 基础用法

```html
<v-pagination v:value="page" :total="500" showTotal></v-pagination>
```

### Props

| 参数       | 说明                     | 类型    | 默认值 |
| ---------- | ------------------------ | ------- | ------ |
| value      | 当前页（v:value 双向）   | Number  | 1      |
| total      | 总条数                   | Number  | 0      |
| pageSize   | 每页条数                 | Number  | 10     |
| maxButtons | 页码按钮上限（含首尾省略号）| Number | 7     |
| showTotal  | 显示总数                 | Boolean | false  |

### Events

| 事件名 | 说明       | 回调参数 |
| ------ | ---------- | -------- |
| update | 页码变化时 | page     |

## Badge 徽标

右上角数字或小红点标记，可包裹任意内容或独立使用。

### 基础用法

```html
<v-badge :count="5"><v-btn>消息</v-btn></v-badge>
<v-badge dot><v-avatar name="A"></v-avatar></v-badge>
<v-badge :count="120" :max="99"></v-badge>
```

### Props

| 参数   | 说明               | 类型    | 默认值 |
| ------ | ------------------ | ------- | ------ |
| count  | 数字（0 不显示）   | Number  | 0      |
| dot    | 小红点模式         | Boolean | false  |
| max    | 超过显示 max+      | Number  | 99     |
| hidden | 隐藏徽标           | Boolean | false  |

### Slots

| 插槽名 | 说明             |
| ------ | ---------------- |
| -      | 被标记的内容     |

## Avatar 头像

图片或字符头像，图片加载失败自动回退到首字符。

### 基础用法

```html
<v-avatar src="/user.jpg" name="Alice"></v-avatar>
<v-avatar name="Bob" size="lg" shape="square"></v-avatar>
```

### Props

| 参数  | 说明                   | 类型            | 可选值              | 默认值 |
| ----- | ---------------------- | --------------- | ------------------- | ------ |
| src   | 图片地址               | String          | -                   | ''     |
| name  | 名称（兜底首字符）     | String          | -                   | ''     |
| size  | 尺寸                   | String / Number | sm / md / lg / px 数值 | md  |
| shape | 形状                   | String          | circle / square     | circle |

## Popover 气泡卡片

点击或悬停弹出的富内容气泡卡片。支持原生 Popover + Anchor Positioning 的浏览器自动获得 top-layer、light dismiss 和视口碰撞翻转；其余浏览器保留原 absolute 定位与 outerclick 回退。

### 基础用法

```html
<v-popover title="标题" content="内容">
  <v-btn>点击</v-btn>
</v-popover>

<v-popover trigger="hover" placement="right" title="用户卡片">
  <v-avatar name="A"></v-avatar>
  <div vslot="content">自定义富内容</div>
</v-popover>
```

### Props

| 参数      | 说明         | 类型   | 可选值                      | 默认值 |
| --------- | ------------ | ------ | --------------------------- | ------ |
| title     | 标题         | String | -                           | ''     |
| content   | 内容         | String | -                           | ''     |
| placement | 弹出方向     | String | top / bottom / left / right | top    |
| trigger   | 触发方式     | String | click / hover               | click  |

### Slots

| 插槽名  | 说明           |
| ------- | -------------- |
| -       | 触发元素       |
| content | 自定义气泡内容 |

## Skeleton 骨架屏

加载占位骨架屏，`loading` 为 false 时显示真实内容。

### 基础用法

```html
<v-skeleton :loading="loading" avatar :rows="2">
  <div>真实内容</div>
</v-skeleton>
```

### Props

| 参数    | 说明           | 类型    | 默认值 |
| ------- | -------------- | ------- | ------ |
| loading | 是否显示骨架   | Boolean | true   |
| rows    | 文本行数       | Number  | 3      |
| avatar  | 显示头像占位   | Boolean | false  |
| title   | 显示标题占位   | Boolean | true   |

### Slots

| 插槽名 | 说明                   |
| ------ | ---------------------- |
| -      | 加载完成后显示的内容   |

## Breadcrumb 面包屑

层级导航面包屑，链接自动接入 vrouter。

### 基础用法

```html
<v-breadcrumb :items="items" separator="/"></v-breadcrumb>

<script setup>
  items = [
    { label: "首页", path: "/" },
    { label: "组件", path: "/c/breadcrumb" },
    { label: "面包屑" },
  ]
</script>
```

### Props

| 参数      | 说明                                | 类型   | 默认值 |
| --------- | ----------------------------------- | ------ | ------ |
| items     | 项配置 [{label, path}]，末项不渲染链接 | Array  | []     |
| separator | 分隔符                              | String | /      |

## Dialog 对话框

在保留当前页面状态的情况下，告知用户并承载相关操作。基于原生 `<dialog>` 的 top-layer、焦点圈定、Esc 关闭与焦点恢复，保留 `v:visible` 等组件 API。

### 基础用法

```html
<v-btn @click="showDialog = true">点击打开 Dialog</v-btn>

<v-dialog v:visible="showDialog" title="提示">
  <span>这是一段信息</span>
  <div vslot="footer">
    <v-btn @click="showDialog = false">取消</v-btn>
    <v-btn color="primary" @click="showDialog = false">确定</v-btn>
  </div>
</v-dialog>

<script setup>
  showDialog = false
</script>
```

### 紧凑模式

```html
<v-dialog v:visible="showDialog" compact>
  <div>紧凑模式无 header、footer，内容区无背景和内边距，宽高由内容决定</div>
</v-dialog>
```

### 指定位置与菜单模式

```html
<v-dialog
  v:visible="showMenu"
  compact
  background="transparent"
  :show-close="false"
  :lock-scroll="false"
  :position="{x: 120, y: 80}"
>
  <div>内容显示在视口坐标 (120, 80)；不传 position 时居中</div>
</v-dialog>
```

### Props

| 参数              | 说明                                                         | 类型    | 默认值 |
| ----------------- | ------------------------------------------------------------ | ------- | ------ |
| visible           | 是否显示 Dialog，支持 `v:visible` 双向绑定                   | Boolean | false  |
| title             | Dialog 的标题                                                | String  | Dialog |
| width             | Dialog 的宽度（compact 模式下无效）                          | String  | 50%    |
| closeOnClickModal | 是否可以通过点击遮罩关闭 Dialog                              | Boolean | true   |
| compact           | 紧凑模式，无 header/footer，内容区无背景/内边距，宽高自适应 | Boolean | false  |
| background        | 遮罩背景色；菜单等场景可设为 `transparent`                   | String  | -      |
| position          | 内容左上角视口坐标 `{x, y}`；数字单位为 px，也支持 CSS 长度 | Object  | null   |
| showClose         | 是否显示内置关闭按钮                                         | Boolean | true   |
| lockScroll        | 打开时是否锁定 body 滚动                                     | Boolean | true   |

### Events

| 事件名 | 说明              |
| ------ | ----------------- |
| v-close | Dialog 关闭时触发 |

### Slots

| 插槽名 | 说明                    |
| ------ | ----------------------- |
| -      | Dialog 的内容           |
| title  | Dialog 标题区的内容     |
| footer | Dialog 按钮操作区的内容 |

## Dropdown 下拉菜单

向下弹出的列表。原生 Popover + Anchor Positioning 可用时自动获得 top-layer、light dismiss、Esc 关闭和碰撞翻转，其余浏览器保留原交互。

### 基础用法

```html
<v-dropdown :items="items" @command="handleCommand">
  <v-btn>Dropdown List</v-btn>
</v-dropdown>

<script setup>
  items = [
    { label: "Action 1", value: "1" },
    { label: "Disabled", value: "2", disabled: true },
    { label: "Divider Above", value: "3", divided: true },
  ]
  handleCommand = (val) => { console.log(val) }
</script>
```

### Props

| 参数      | 说明           | 类型                                     | 默认值        |
| --------- | -------------- | ---------------------------------------- | ------------- |
| items     | 菜单项配置列表 | Array<{label, value, disabled, divided}> | []            |
| placement | 菜单弹出位置   | String                                   | bottom-start  |

`placement` 可选值：`bottom-start`、`bottom-end`、`top-start`、`top-end`。

### Events

| 事件名  | 说明           | 回调参数     |
| ------- | -------------- | ------------ |
| command | 点击菜单项触发 | value / item |

### Slots

| 插槽名 | 说明               |
| ------ | ------------------ |
| -      | 触发下拉显示的元素 |
| menu   | 自定义菜单内容     |

## Sidebar 侧边栏

垂直导航菜单，支持多级菜单、图标折叠模式与移动端响应式抽屉。

### 基础用法

```html
<v-sidebar :items="menuItems" v:collapsed="isCollapsed" @v-select="handleSelect">
  <div vslot="header">LOGO</div>
  <div vslot="footer">Footer</div>
</v-sidebar>

<script setup>
  isCollapsed = false
  menuItems = [
    { label: "仪表盘", icon: "<svg>...</svg>", path: "/dashboard" },
    {
      label: "用户管理",
      icon: "<svg>...</svg>",
      children: [{ label: "用户列表", path: "/users/list" }, { label: "角色权限", path: "/users/roles" }],
    },
  ]
  handleSelect = (item) => { console.log("Selected:", item) }
</script>
```

### 受控模式

绑定 `v:value` 后菜单项根据 `item.path === value` 自动高亮，点击不跳转、仅更新 value（适用于 SPA 场景）：

```html
<v-sidebar :items="menuItems" v:value="currentPath"></v-sidebar>
```

### Props

| 参数           | 说明                                                             | 类型                                 | 默认值 |
| -------------- | ---------------------------------------------------------------- | ------------------------------------ | ------ |
| items          | 菜单项配置列表                                                   | Array<{label, icon, path, children}> | []     |
| collapsed      | 是否折叠（支持 v:collapsed 双向绑定）                            | Boolean                              | false  |
| width          | 展开时的宽度                                                     | String                               | 240px  |
| collapsedWidth | 折叠时的宽度                                                     | String                               | 64px   |
| value          | 受控当前路径（v:value），设置后点击不跳转、仅更新 value          | String                               | null   |
| pathPrefix     | 链接前缀，`''` = 按所属 vrouter 路由空间解析；`'@'` = 跳过前缀                      | String                               | ''     |

### Events

| 事件名 | 说明             | 回调参数 |
| ------ | ---------------- | -------- |
| v-select | 选中菜单项时触发 | item     |

### Slots

| 插槽名 | 说明                        |
| ------ | --------------------------- |
| header | 侧边栏顶部区域（如 Logo）   |
| footer | 侧边栏底部区域（如折叠按钮）|

## Tabs 标签页

选项卡切换组件，提供 line / card / pills 三种风格。
不传默认插槽时底部不保留额外间距，组件下边缘即 tab 底线，可放在工具栏中用 `align-items: flex-end` 与按钮/输入框底边对齐。

### 基础用法

```html
<v-tabs v:value="activeTab" :items="items">
  <div v-if="activeTab === '1'">用户管理内容</div>
  <div v-if="activeTab === '2'">配置管理内容</div>
</v-tabs>

<script setup>
  activeTab = "1"
  items = [
    { label: "用户管理", value: "1" },
    { label: "配置管理", value: "2" },
    { label: "角色管理", value: "3", disabled: true },
  ]
</script>
```

### 样式变体

```html
<v-tabs variant="card" v:value="tab" :items="items">...</v-tabs>
<v-tabs variant="pills" v:value="tab" :items="items">...</v-tabs>
```

### Props

| 参数    | 说明                                 | 类型                            | 默认值 |
| ------- | ------------------------------------ | ------------------------------- | ------ |
| items   | 标签项配置列表                       | Array<{label, value, disabled}> | []     |
| value   | 当前选中的值（支持 v:value 双向绑定）| String                          | ''     |
| variant | 样式变体                             | String                          | line   |

`variant` 可选值：`line`、`card`、`pills`。

### Events

| 事件名 | 说明           | 回调参数 |
| ------ | -------------- | -------- |
| update | 切换标签时触发 | value    |

### Slots

| 插槽名 | 说明         |
| ------ | ------------ |
| -      | 标签页内容区 |

## Tree 树形组件

轻量树形组件，支持展开/收起与完全自定义的行渲染。

### 基础用法（默认渲染）

```html
<v-tree :items="treeData"></v-tree>

<script setup>
  treeData = [
    {
      name: "Root",
      expand: true,
      items: [
        { name: "Child 1" },
        { name: "Child 2", items: [{ name: "Grandchild" }] },
      ],
    },
  ]
</script>
```

节点字段：`name`（显示文本）、`items`（子节点数组）、`expand`（是否展开）。

### 自定义行渲染

默认插槽通过 `vbind` 暴露 `row`（节点数据）和 `depth`（深度）：

```html
<v-tree :items="treeData">
  <div :style="{paddingLeft: (depth * 20) + 'px'}" @click="row.expand = !row.expand">
    {{ row.name }}
  </div>
</v-tree>
```

### Props

| 参数  | 说明                       | 类型   | 默认值 |
| ----- | -------------------------- | ------ | ------ |
| items | 树形数据                   | Array  | []     |
| depth | 当前深度（递归内部使用）   | Number | 0      |

### Slots

| 插槽名 | 说明       | 绑定                       |
| ------ | ---------- | -------------------------- |
| -      | 行内容定义 | row（节点数据）, depth（深度）|

## Theme 主题切换

浅色 / 深色 / 跟随系统三态主题开关，状态由全局服务 `$theme` 管理，组件只负责展示与切换。

### 基础用法

```html
<v-theme></v-theme>
```

点击按 `light → dark → auto → light` 循环，图标对应当前偏好（太阳 / 月亮 / 显示器）。`auto` 通过 `matchMedia('(prefers-color-scheme: dark)')` 实时跟随系统；系统主题变化、其他组件调用 `set`、跨标签页修改都会同步按钮状态。

### `$theme` API

```js
$theme.get()        // 用户偏好：'light' | 'dark' | 'auto'
$theme.resolved()   // 实际生效主题：'light' | 'dark'
$theme.set('auto')  // 写入偏好并落 documentElement[theme]；同值 no-op、不通知
$theme.cycle()      // 按三态顺序切换
const off = $theme.subscribe(({preference, resolved}) => {})
```

偏好保存在 `localStorage['vhtml-ui-theme']`。`documentElement` 的 `theme` 属性始终是解析后的 `light` / `dark`，业务 CSS 直接写 `:root[theme="dark"]` 即可；裸 HTML 应用如需避免首帧闪烁，可在引入脚本前用同一存储键提前设置该属性。

主题运行时挂在 `window`（`Symbol.for('vhtml.theme.runtime')`）而非某一次模块实例：模块被重载（`clearScoped` / import epoch）后 `$theme` 仍是同一个服务对象，全局监听只挂一次、不随重载累积。模块重载后 env 会同步一次 DOM，但**偏好与解析结果没变时不通知订阅者**——重载本身不算一次「主题变了」。

### 尺寸

宽高比 1:1，高度跟随宿主（例如 `v-theme { height: 1.4rem; }`），未给高度时兜底 24px。

## Lang 语言切换

简洁的语言三态切换组件：固定中文、固定英文、跟随设备。集成 vhtml 的 i18n 功能，并与支持设备偏好的原生客户端同步。

### 基础用法

```html
<v-lang></v-lang>
```

### 组件特性

- 点击按 `zh-CN → en-US → system → zh-CN` 循环；中文偏好显示 EN，英文偏好显示中，`system` 显示地球图标
- 同时读取 `$i18n.getPreference()` 与 `getLocale()`：地球图标表达跟随设备偏好，实际文案仍使用解析后的语言
- 自动同步原生设置、Web 设置页及其它 `$i18n` 调用；系统语言变化后可由应用入口调用 `refreshLocale()` 刷新
- 文字垂直滚动切换动画 + SVG 圆环扫过动画；宽高比 1:1，高度随宿主
- 悬停有颜色变化和微动效
- 无外部 Props，内部自动管理状态

### 使用场景

适合放置在页面顶部导航栏、设置面板等位置：

```html
<header class="header">
  <h1>Logo</h1>
  <div class="header-actions">
    <v-lang></v-lang>
    <v-btn>登录</v-btn>
  </div>
</header>
```

## $message 全局消息

全局 toast / dialog API（v0.10.3 起自 vhtml 内核迁入本库）。本库 env.js 经 `all.define('$message', vmessage)` 注册到 manager.globals，应用挂载本库模块后，模板与脚本中直接调用 `$message.xxx`（经 $mod root 链回落解析）。

```js
$message.info('Notice')
$message.success('Done')
$message.warning('Careful')
$message.error('Failed')
// confirm / prompt 为空值语义：取消不是错误，永不 reject
const ok = await $message.confirm('Delete?')   // 确认 → true；取消/Esc/关闭/点遮罩 → false
if (!ok) return
const name = await $message.prompt('Name', 'default')  // 确认 → 输入值；取消 → null
if (name == null) return
$message.copy('text')   // 复制到剪贴板 + 成功提示
```

### 选项

- Toast options: `{ duration = 3000, showClose, onClose }`（`duration: 0` = 不自动关闭）
- Dialog options: `{ title, confirmText, cancelText, onConfirm, onCancel }`
- `prompt(message, value)` 默认把 `message` 作为 header 标题，正文只显示输入框；显式传 `title` 时保留“自定义标题 + message 说明”。
- 弹窗显示后 Enter 确认、Esc 取消；打开弹窗的按键、长按连发和输入法选词不会触发确认。
- 键盘回归测试：[test/vmessage.html](../test/vmessage.html)，从仓库根目录启动静态 HTTP 服务后在浏览器打开；仅使用页面内计数，不调用业务 API。
- `confirm` / `prompt` 取消或关闭时 **resolve 空值**：confirm → `false`、prompt → `null`（空字符串输入是合法值，用 `null` 区分取消）；永不 reject，无需挂 `.catch`；`onCancel` 回调照常触发
