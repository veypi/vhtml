/*
 * check_core.mjs — vhtml 静态检查器的纯逻辑核。
 *
 * 不碰 node:fs / process：文件内容由调用方以 [{path, text}]（读失败给 {path, error}）
 * 传入，编译核（compileCode / prepareSource / parseAccessChain）由调用方注入。
 * Node 入口 cli/vhtml/check.mjs 与内嵌 goja bundle（toolkit/check.bundle.js）
 * 共用本文件，保证两种宿主下检查语义、列号（UTF-16 索引）与正则行为完全一致。
 *
 * 契约（与旧 check.mjs 一致，2026-08-28 定稿）：
 * - 返回 findings 数组 [{file,line,col,severity,kind,message}]
 * - kind：syntax | vfor | directive | vslot-pair | structure | io
 * - 只编译不执行表达式；不抓语义错误与未定义标识符
 * - 含 Go 模板语法（{{.）的文件整体跳过
 */

const vforRegex = /^\s*(?:\((\w+)\s*,\s*(\w+)\)|(\w+))\s+in\s+(.+?)\s*$/
const KNOWN_V = new Set([
  'v-if', 'v-else-if', 'v-else', 'v-for', 'v-show', 'v-html',
  'vslot', 'vslot-inherit', 'vref', 'vrefof', 'vsrc', 'no-vhtml',
  'single',
])
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
])
// 合法可省略闭合的标签：balance 检查时自动弹栈，不报警
const AUTOCLOSE_OK = new Set([
  'li', 'p', 'dt', 'dd', 'option', 'tr', 'td', 'th',
  'thead', 'tbody', 'tfoot', 'colgroup', 'html', 'head', 'body',
])

export function runCheck(files, core) {
  const { compileCode, prepareSource, parseAccessChain } = core

  const findings = []
  const add = (file, line, col, severity, kind, message) =>
    findings.push({ file, line, col, severity, kind, message })

  function tryCompile(code, isAsync) {
    try {
      compileCode(prepareSource(code, 'vhtml-check', { setup: true }).source, { async: isAsync })
      return null
    } catch (e) {
      return String(e?.message || e).split('\n')[0].slice(0, 160)
    }
  }

  const firstLine = (s) => String(s).split('\n')[0].slice(0, 160)
  const blankKeepNewlines = (m) => m.replace(/[^\n]/g, ' ')

  function checkAttr(file, line, col, name, value, tag = '') {
    if (name.startsWith('v:')) {
      if (!parseAccessChain(value)) add(file, line, col, 'E', 'syntax', `${name} requires a static property path`)
      return
    }
    if (name === 'v-for') {
      const mm = vforRegex.exec(value)
      if (!mm) {
        add(file, line, col, 'E', 'vfor', `malformed v-for: "${firstLine(value)}" (expect "(k, i) in list" or "k in list")`)
        return
      }
      const err = tryCompile(mm[4], false)
      if (err) add(file, line, col, 'E', 'syntax', `v-for expression: ${err}`)
      return
    }
    if (name === 'v-if' || name === 'v-else-if' || name === 'v-show' || name === 'v-html') {
      // v-html 只在 <div> 上生效：写到别的元素上内容不渲染，运行时直接报错。
      if (name === 'v-html' && tag && tag !== 'div') {
        add(file, line, col, 'E', 'directive', `v-html only works on <div> (here <${tag}>): the content will not render — use <div v-html="...">`)
        return
      }
      if (!value) { add(file, line, col, 'W', 'directive', `${name} missing expression`); return }
      const err = tryCompile(value, false)
      if (err) add(file, line, col, 'E', 'syntax', `${name} expression: ${err}`)
      return
    }
    if (name.startsWith(':')) {
      if (!value) { add(file, line, col, 'W', 'directive', `${name} missing binding value`); return }
      const err = tryCompile(value, false)
      if (err) add(file, line, col, 'E', 'syntax', `binding ${name}: ${err}`)
      return
    }
    if (name.startsWith('@')) {
      // 修饰器独占形态（@click.stop / @dragover.prevent 无值）是合法 runtime 形态
      if (!value) {
        if (!name.includes('.')) add(file, line, col, 'W', 'directive', `${name} missing handler`)
        return
      }
      // compileCode 表达式/语句双路径与运行时 @event 一致
      const err = tryCompile(value, false)
      if (err) add(file, line, col, 'E', 'syntax', `handler ${name}: ${err}`)
      return
    }
    if (name.startsWith('v-') && !KNOWN_V.has(name)) {
      add(file, line, col, 'W', 'directive', `unknown directive "${name}" (v-fo typo?)`)
    }
  }

  function checkFile(entry) {
    const file = entry.path
    if (entry.error) {
      add(file, 1, 1, 'E', 'io', firstLine(entry.error))
      return
    }
    const text = entry.text
    // Go 模板文件（rses 壳 root.html 类）：运行时编译的是渲染后产物，源码跳过
    if (text.includes('{{.')) return
    const lineStarts = [0]
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\n') lineStarts.push(i + 1)
    }
    const lineCol = (idx) => {
      let lo = 0, hi = lineStarts.length - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (lineStarts[mid] <= idx) lo = mid
        else hi = mid - 1
      }
      return [lo + 1, idx - lineStarts[lo] + 1]
    }

    let work = text

    // 1) HTML 注释整体遮蔽（运行时同样不编译注释内表达式）
    work = work.replace(/<!--[\s\S]*?(-->|$)/g, blankKeepNewlines)

    // 2) script 块：内联脚本按 async 语句块编译（setup/dispose/普通），src= 外链跳过
    work = work.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/g, (m, attrs, body, off) => {
      if (!/\bsrc\s*=/.test(attrs) && body.trim()) {
        const [line, col] = lineCol(off)
        const err = tryCompile(body.trim(), true)
        if (err) add(file, line, col, 'E', 'syntax', `script block: ${err}`)
      }
      return blankKeepNewlines(m)
    })

    // 3) 标签：属性级检查 + vslot/标签 balance 记账（标签随后遮蔽，供 text 提取）
    const tagStack = []
    let vslotOpen = 0
    work = work.replace(/<\/?([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g, (m, name, attrText, off) => {
      const [line, col] = lineCol(off)
      const closing = m.startsWith('</')
      const selfClose = /\/\s*>$/.test(m)
      const lower = name.toLowerCase()

      if (!closing) {
        if (lower === 'vslot') vslotOpen++
        const attrRe = /([:@A-Za-z_][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g
        let a
        while ((a = attrRe.exec(attrText))) {
          const value = a[2] ?? a[3] ?? a[4] ?? ''
          checkAttr(file, line, col + 1 + a.index, a[1], value, lower)
        }
        if (selfClose || VOID_TAGS.has(lower)) {
          if (selfClose && lower === 'vslot') vslotOpen--
        } else {
          tagStack.push({ name: lower, line })
        }
      } else {
        if (lower === 'vslot') {
          if (vslotOpen > 0) vslotOpen--
          else add(file, line, col, 'W', 'vslot-pair', 'closing </vslot> without opening')
        }
        // balance：弹掉可省略闭合标签后比对栈顶
        while (tagStack.length && AUTOCLOSE_OK.has(tagStack[tagStack.length - 1].name) && tagStack[tagStack.length - 1].name !== lower) {
          tagStack.pop()
        }
        if (tagStack.length && tagStack[tagStack.length - 1].name === lower) {
          tagStack.pop()
        } else {
          add(file, line, col, 'W', 'structure', `closing </${lower}> has no matching open tag`)
        }
      }
      return blankKeepNewlines(m)
    })

    // 4) 剩余 text 区：{{ }} 插值编译检查
    let mm
    const interpRe = /\{\{([\s\S]*?)\}\}/g
    while ((mm = interpRe.exec(work))) {
      const expr = mm[1].trim()
      if (!expr) continue
      const [line, col] = lineCol(mm.index)
      const err = tryCompile(expr, false)
      if (err) add(file, line, col, 'E', 'syntax', `interpolation: ${err}`)
    }

    // 5) 收尾：未闭合标签 / 未闭合 vslot
    for (const t of tagStack) {
      if (!AUTOCLOSE_OK.has(t.name)) add(file, t.line, 1, 'W', 'structure', `<${t.name}> never closed`)
    }
    if (vslotOpen > 0) add(file, 1, 1, 'W', 'vslot-pair', `${vslotOpen} <vslot> never closed`)
  }

  for (const entry of files) checkFile(entry)
  return findings
}
