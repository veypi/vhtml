# vhtml 工程约定

面向在本仓工作的开发者与 AI 代理。框架用法见 [SKILL.md](ui/docs/SKILL.md) 与 `docs/`。

## 分支与发版流程

- `main` 是主分支（稳定线），`dev` 是开发分支；日常改动在 `dev` 上进行，`main` 不直接接受提交。
- 发版流程：
  1. 在 `dev` 上跑通测试（`npm test`）
  2. 更新 CHANGELOG 版本节（若有）与相关文档
  3. 提交并推送 `dev`
  4. 合并 `dev` 到 `main`
  5. 在 `main` 上打版本 tag 并发版（版本号在 `package.json` 的 `version`）
  6. 切回 `dev` 继续开发
- `main` 与 `dev` 禁止 force push、禁止删除；已发布的 tag 不重写。

## 官方组件

- `ui/` 根目录是官方组件库；组件文件名不带 `v-` 前缀，消费方通过 `/v` alias 使用 `<v-xxx>`。
- `ui/page/` 是 vhtml 与官方组件的内置介绍页，`ui/examples/` 是组件示例，`ui/README.md` 维护组件 Props / Events / Slots。
- 修改组件时同步更新对应示例、组件文档与 `ui/langs.json`；翻译只走 `vhtml i18n add/scan` 管道。
- 组件保持纯静态 HTML/JS，不侵入 `src/` 运行时，也不把组件打进 `vhtml.min.js`。

## 手册镜像

- `ui/docs/SKILL.md` 是框架手册上游；`../aic-skills/vhtml/SKILL.md` 是它的整文件发布镜像，
  包括 frontmatter，不在技能仓单独维护另一套内容。
- 修改后同步整文件，并运行 `cmp ui/docs/SKILL.md ../aic-skills/vhtml/SKILL.md` 核对。

## 构建产物

`dist/` 是已跟踪的构建产物：改 `src/` 后必须重新构建并一并提交（`npm run build`），
否则消费方拿到的仍是旧运行时。哈希文件名会随内容变化，提交时包含新增与删除两侧。

`toolkit/check.bundle.js` 同样是已跟踪产物：`toolkit/` 是 vhtml 工具面（`vhtml check` /
`vhtml i18n`）的纯 Go 库形态，宿主（aic-pod / aic 的 vsh 虚拟命令）直接 import 它。
改 `toolkit/js/*.mjs` 或 `src/compile.js` 后必须重跑 `npm run build:toolkit` 并提交 bundle，
再跑 `go test ./toolkit/...`；不要手改 bundle。
