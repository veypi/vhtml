# vhtml 工程约定

面向在本仓工作的开发者与 AI 代理。框架用法见 [SKILL.md](SKILL.md) 与 `docs/`。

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

## 构建产物

`dist/` 是已跟踪的构建产物：改 `src/` 后必须重新构建并一并提交（`npm run build`），
否则消费方拿到的仍是旧运行时。哈希文件名会随内容变化，提交时包含新增与删除两侧。
