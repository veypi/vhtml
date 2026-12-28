# toolkit

vhtml 工具面的**纯 Go 库形态**：`check`（模板静态检查）与 `i18n`（scan/add）以库函数暴露，
文件访问经 `toolkit.FileSystem` 抽象，宿主把 vsh 之类的东西注入即可。

- **零进程外依赖**：检查逻辑预打包进 `check.bundle.js`（`//go:embed`），运行时在
  [goja](https://github.com/dop251/goja) 纯 Go JS 虚拟机里跑——不需要 Node、不需要本机 Go 工具链、
  不需要现场编译，也不依赖磁盘上的 `src/compile.js`。
- **无根包副作用**：不 import `github.com/veypi/vhtml` 根包（根包 `init()` 会注册 HTTP Router 并
  内嵌整套 `ui/src/dist`）。宿主（例如设备端 Pod）只引本包即可。
- **语义唯一**：检查逻辑本体在 `js/check_core.mjs`（纯函数，无 node 依赖），Node 入口
  `cli/vhtml/check.mjs` 与内嵌 bundle 共用同一份实现；表达式编译走 `src/compile.js`
  （DOM-free 纯编译核，与运行时一致，只编译不执行）。

## API

```go
res, err := toolkit.Check(ctx, fsys, toolkit.CheckOptions{Paths: []string{"ui"}, Stderr: os.Stderr})
// err != nil 只表示工具故障；模板有问题是正常结果（res.Findings 非空）
// res.Files == 0 表示没有可检查文件（警告已写到 Stderr）
toolkit.WriteText(os.Stdout, res.Findings)   // 或 WriteJSON
code := toolkit.ExitCode(res.Findings, err)  // 0 无发现 / 1 有发现 / 2 工具故障
```

`toolkit.OSFS{}` 是进程文件系统适配器（相对路径相对进程工作目录）。
vsh 宿主用 `Invocation.FS` 写一个几十行的适配器即可（见 `aic-pod/exec/execution/vhtmlcmd`）。

i18n 侧：`I18nScan` / `I18nAdd` 走显式 `I18nOptions`（无包级可变状态），
`I18nOptions.DryRun` 让 scan 只报告、不写回翻译文件（云端技能包等只读审计）。

## 维护

改动 `toolkit/js/*.mjs` 或 `src/compile.js` 后必须重新打包并提交产物：

```bash
npm run build:toolkit     # = node toolkit/build.mjs（用仓库 node_modules 里的 esbuild）
go test ./toolkit/...
```

`check.bundle.js` 是已跟踪产物（与 `dist/` 同样的约定），不要手改。
