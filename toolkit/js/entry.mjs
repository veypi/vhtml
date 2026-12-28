// entry.mjs — 内嵌 goja bundle 的入口（toolkit/build.mjs 打包成 check.bundle.js）。
//
// 只暴露一个 JSON 字符串进、JSON 字符串出的函数，避免 Go 侧映射 JS 对象的差异：
//   globalThis.__vhtmlRunCheck('{"files":[{"path":"a.html","text":"<body></body>"}]}')
//     -> '[{"file":"a.html","line":1,"col":1,"severity":"E","kind":"syntax","message":"..."}]'
import { compileCode, prepareSource, parseAccessChain } from '../../src/compile.js'
import { runCheck } from './check_core.mjs'

globalThis.__vhtmlRunCheck = (payload) => {
  const { files } = JSON.parse(payload)
  return JSON.stringify(runCheck(files, { compileCode, prepareSource, parseAccessChain }))
}
