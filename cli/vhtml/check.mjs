#!/usr/bin/env node
/*
 * check.mjs — vhtml 静态检查器的 Node 入口（v0.10.2 契约）
 * Copyright (C) 2024 veypi <i@veypi.com>
 *
 * 契约（2026-08-28 定稿，v0.10.3 冻结后破坏性变更走大版本）：
 * - 用法：node check.mjs [--json] <file.html...>
 * - 退出码：0 = 无发现；1 = 有发现（E/W 任一）；2 = 工具故障
 *   （编译核缺失、IO 错误）——明确报错而非静默通过
 * - 输出：text = `<file>:<line>:<col> [E|W] <kind>: <message>` 每行一条；
 *   --json = findings 数组 [{file,line,col,severity,kind,message}]
 * - kind：syntax（表达式/语句编译失败）| vfor（v-for 结构非法）|
 *   directive（未知 v- 指令，拼写疑似）| vslot-pair | structure（标签失衡）
 * - 检查语义与运行时一致：表达式经任务 0 剥离的纯编译核 compileCode
 *   编译（只编译不执行，无副作用）；不抓语义错误与未定义标识符
 *   （has 恒 true + 运行期 warnMissedIdentifier 是运行时机制）
 * - 含 Go 模板语法（{{.）的文件视为服务端模板（如 rses/ui/root.html），
 *   跳过整体检查——运行时编译的是 Go 渲染后的产物，源码静态检查无意义
 *
 * 检查逻辑本身在 ../../toolkit/js/check_core.mjs（纯函数，无 node 依赖），
 * 与内嵌 goja 的 toolkit/check.bundle.js 共用同一份实现。
 *
 * 环境：VHTML_COMPILE_CORE = 纯编译核 compile.js 的绝对路径（缺省用仓库内 ../../src/compile.js）
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runCheck } from '../../toolkit/js/check_core.mjs'

const corePath =
  process.env.VHTML_COMPILE_CORE ||
  fileURLToPath(new URL('../../src/compile.js', import.meta.url))
let core
try {
  core = await import(pathToFileURL(corePath).href)
} catch (e) {
  console.error(`[vhtml check] cannot load compile core at ${corePath}: ${e.message}`)
  process.exit(2)
}

const args = process.argv.slice(2)
const jsonMode = args.includes('--json')
const files = args.filter((a) => !a.startsWith('--'))
if (files.length === 0) {
  console.error('[vhtml check] no input files')
  process.exit(2)
}

const entries = files.map((file) => {
  try {
    return { path: file, text: readFileSync(file, 'utf8') }
  } catch (e) {
    return { path: file, error: e.message }
  }
})

const findings = runCheck(entries, core)

if (jsonMode) {
  console.log(JSON.stringify(findings, null, 1))
} else if (findings.length === 0) {
  console.log('vhtml check: OK')
} else {
  for (const f of findings) {
    console.log(`${f.file}:${f.line}:${f.col} [${f.severity}] ${f.kind}: ${f.message}`)
  }
}
process.exit(findings.length > 0 ? 1 : 0)
