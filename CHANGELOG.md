# 更新日志

## [0.14.4] - 2027-01-02

- **浏览器 Back 拦截器 `setBrowserPopInterceptor(fn)`**：browser history 条目 state 新增沿栈单调递增的 `__vhtmlSeq`（`replaceState` 保留原序号），`popstate` 时在通知 browser `RouterView` 前先调拦截器（仅 `step > 0` 的明确后退；前进、hash 同序号、外部无序号条目不触发）。`fn()` 返回 `true` 时以 `history.go(step)` 抵消本次浏览器遍历并吞掉补偿 `popstate`（主路由零通知、历史栈不增条目）；返回 `false` 或抛错均回落原生 Back。实例方法 `VHTML.setBrowserPopInterceptor`（或命名导出）返回幂等注销函数，供 aic OS 多窗口按鼠标所在窗口分发返回；`ui/docs/SKILL.md`（含镜像）已同步，版本保持 0.14.4，`dist/` 已重建。

- **修复 `vhtml.min.js` 多挂载下 404**：非 debug 下全局单例 `Router` 同时挂载在 `/v` 与嵌套 `/vb/v` 时，精确路由 `"vhtml.min.js"` 经 `MountHandler` 按静态 `router.String()`（仅代表后一次挂载的 `/v`）做 `StripPrefix` 导致 `/vb/v/vhtml.min.js` 404。现精确路由直接使用底层 `staticHandler` 并以固定根相对路径 `/vhtml.min.js` 调用，完整保留 ETag / `?__v=` immutable / 304 语义且与挂载深度无关；新增多挂载回归测试 `multi_mount_test.go`。
- **缓存键改逐文件内容哈希，删除 `vhtml-version` 响应头（embed only，无兼容层）**：`manifest.json`（静态 `{"schema":1}` opt-in）新增 `hashes` 表（模块相对路径 → sha1 前 12 位 hex，排除 `manifest.json` 与 `root.html`）。删除 `vhtml-version` 响应头及前端 `meta.version`/`normalizeVersion`/`bootstrapHref` 随机引导/`versionFor`/`_staleVersions`；前端由 `manifest.js` 加载后同步 `registerModuleHashes`/`removeModuleHashes` 到 `resource.js` 注册表，单参数 `versionedHref(href)` 按同源最长前缀模块根命中 `hashes` 拼 `?__v=<fileHash>`（查不到/跨源/已带 `__v` 返回 `null`）。`moduleCacheControl(hashes)` 仅对 `contentHashedPath` 或 `__v` 恰等于 `hashes[path]` 的请求给 `immutable`（含 304），其余 `no-cache`；壳 `frameworkVersion` 改为 `hashes["vhtml.min.js"]`，`/v/vhtml.min.js` embed 下走静态 handler。UFS 动态文件与 debug 磁盘直读不启用该机制（裸 URL + ETag/304 或 `no-store`）；`aic` 公开技能 `file.go` 的 `vhtml-version` 死头同步删除。文档 `docs/architecture/module-runtime.md` 与 `ui/docs/SKILL.md`（镜像 `aic-skills/vhtml/SKILL.md`）已更新，`dist/` 已重建。
- **Profile 组件化槽规则（破坏性）**：删除静态 fragment 加载、purity 闸门与 `addSlotOverride`/`removeSlotOverride` 片段 API，改为根模块 host 专用 `setSlotOverrides(source, rules)` 按来源整组注册完整 vhtml 组件。支持 `override`（默认）/ `soft` / `append`、同槽多规则、可选 `config` prop 和出口 `vbind` 响应式 props（子组件须在 `$data` 预声明同名字段）；override/soft 最后一条生效，append 按声明顺序全部追加。规则身份跨 config 更新与重排稳定，组件、watcher、异步挂载和错误状态随来源替换完整释放；失败使用框架可见占位并经 `slotOverrideErrors()` 诊断，不做旧数据兼容。`slotOverrideHits()` 返回当前实际挂载存活规则的 `{component, slot, url, count}[]`（同槽未挂载的 override 不再混入）；卸载样式在无同 ref 活实例后经 `clearComponentStyles` 连同对应 descriptor 一起释放，不 bump 全局 import epoch、不 retire 模块上下文。另：`setLocation` params 的 null/undefined 与 query 一致删除键，unsafe 模块 `$router` 桥接补传 `options`。
- **primary alias 原子热替换**：新增 `setPrimaryAliases(table)` / `clearPrimaryAliases()`，先完整校验再 copy-on-write 换表，拒绝半张无效表；只影响之后挂载的组件，不隐式重挂现有实例。unsafe 模块同步禁用这些宿主注册口。
- **审查修复：ESM 裸 URL 身份恒定、槽规则显式换表代际与无后缀缓存清理**：①原生 ESM 路径 `importModule` 与 `NativeExecutor.import` 不再走 `versionedHref`，固定把裸 URL 交给 `importNative`（仅按 `importEpoch` 带 `__ve`），消除异步 `manifest.json` hashes 到达前后同一模块在浏览器模块表中分裂成两份实例的时序问题；`modulepreload` 同步去掉 `?__v=`，入口/depth 1 用 `withImportBust(href)`、深层传递依赖用裸 `href`，与真实 ESM 请求严格一致。fetch 型资源（模板、`ModuleResources.open` GET/HEAD、head script/link）保留逐文件 `?__v=` hash 机制。②`setSlotOverrides` 为每条规则维护单调挂载代际 `gen`（不放进对外稳定的 `rule.id`）：同 `config` 显式重发（含同 tick 先 `[]` 再重加）换新 `gen` 重挂组件，配合 `clearScoped` 热预览同 URL 更新源码生效；纯 `config` 变化保留 `gen` 只更新 `data.config` 不重挂；纯响应式重算仍不重试失败规则。③槽规则 `rule.source` 在注册时一次规范化为补 `.html` 的 fetch URL（与 `parseRef`/`fetchUI` 缓存键一致），卸载最后一个活实例时 `clearComponentStyles` 能同时清掉 descriptor 缓存与 `<style>`（覆盖省略 `.html` 的规则 `url`）。补充 `test/slot-override.test.js`、`test/versioned_url.test.js`、`test/manifest.test.js` 回归；`docs/architecture/module-runtime.md` 与 `ui/docs/SKILL.md`（含镜像）同步；版本保持 0.14.4，`dist/` 已重建。
- **手册与产物**：`ui/docs/SKILL.md` 更新新契约，frontmatter `version` 0.5.5 → 0.5.6（发版时同步 `aic-skills/vhtml/SKILL.md` 整文件镜像），`test/alias.test.js` 与 `test/slot-override.test.js` 覆盖原子替换、组件交互、vbind/config、append 保状态、错误不因响应式重算重试和 host-only 边界；`dist/` 已重建。

## [0.14.3] - 2026-12-30

- **缓存参数只保留 `__v`，删除引导参数 `__vn`**：此前版本未知的引导请求（`/env.js` 版本探测、跨模块首次模板请求）在 `?__vn=<nonce>` 上放随机值；在 ESA「缓存键只保留 `__v`、忽略其它 query 参数且强制 30 天 TTL」的规则下，`__vn` 被忽略导致 `/env.js?__vn=...` 直接 HIT 旧缓存并返回旧的 `vhtml-version` 响应头，客户端学到旧版本后拼出的 `?__v=<旧版本>` 又精确命中 30 天缓存的旧组件，部署后刷新页面也持续拿到旧页面。现 `bootstrapHref` 统一改为在 `VERSION_PARAM`（`__v`）上放一次性随机值（`?__v=<随机值>`），利用 ESA 保留的缓存键参数强制每次回源学新版本；删除 `NONCE_PARAM` 导出，`templateRef` 只剔除 `__v`。`package.json` 与 `cli/vhtml/main.go` 版本同步至 `0.14.3` / `v0.14.3`。
- **SPA 壳入口 `vhtml.min.js` 自动携带框架版本键 `?__v=`**：新增包级 `frameworkVersion`（等于 `/v` 挂载点的框架内容版本，非各业务模块的 UI 版本），通过 `shellAttrs` 统一注入 `WrapUI` / `SPAHandler` / `SpaConfig` 与 `/v` 自身的 `WithSPA` 模板变量；模板中写 `vhtml.min.js{{with .frameworkVersion}}?__v={{.}}{{end}}`（debug 模式为空、保持裸 URL）。同时给 `/v/vhtml.min.js` 专用路由补上 `renderEnv`，使其响应也携带与其他 `/v` 资源一致的 `vhtml-version` 响应头。壳路由（无后缀 SPA 路径）在 ESA 规则中走 `bypass_all` 每次回源，新版本二进制上线后壳立即输出带新 `?__v=` 的入口 URL，命中 ESA 缓存键里的新值回源拉取新 `vhtml.min.js`（其内部 `index-<hash>.js` 本身按文件名内容哈希寻址），**不再依赖发版后手动刷 ESA `/v/`**。配套壳模板：`vhtml/ui/root.html`、`vbase/ui/root.html`（vbase v1.9.5）、`aic/ui/root.html`。

## [0.14.2] - 2026-12-29

- **工具面抽取为纯 Go `toolkit` 包并内嵌 goja 编译核**：`vhtml check` 与 `vhtml i18n` 的核心实现迁入 `toolkit/`，通过内嵌 goja 运行与运行时同源的编译核（新增 `github.com/dop251/goja` 依赖），不再要求 Node.js、本地 `src/compile.js` 或 `VHTML_COMPILE_CORE`；`toolkit/check.bundle.js` 为已跟踪构建产物（`npm run build:toolkit` 重建），同时供 `aic-pod` / `aic` 的 vsh 内建 `vhtml` 虚拟命令直接 import。`vhtml i18n scan` 新增 `--dry-run`（只报告不写回 `langs.json`，支持只读审计云端 `/skills/{id}/ui`）；`check` 退出码保持 `0` 无 findings / `1` 有 findings / `2` 工具失败显式报错，`cli/vhtml` 瘦身为 toolkit 薄封装，`exitCodeError` 正确映射退出码。框架手册 `ui/docs/SKILL.md` 已同步。
- **Tabs 无内容插槽时不保留底部间距**：`.v-tabs-nav` 的 `margin-bottom` 移到 `.v-tabs-content > vslot` 的 `margin-top`，无默认插槽时隐藏内容区，组件下边缘即 tab 底线，可在工具栏中通过 `align-items: flex-end` 与按钮/输入框底边对齐；`ui/README.md` 同步。
- **框架手册版本随发布递增**：`ui/docs/SKILL.md` frontmatter `version` 0.5.4 → 0.5.5，`aic-skills/vhtml/SKILL.md` 整文件镜像同步（`cmp` 一致）。

## [0.14.1] - 2026-12-27

- **资源缓存策略收紧（不依赖 query 做长缓存）**：普通路径（包括带 `?__v=` 的模块 URL）改为 `Cache-Control: no-cache` + ETag 重验证；只有文件名自带内容哈希的构建产物（如 `index-XXXXXXXX.js`）按路径给 `public, max-age=31536000, immutable`；SPA 壳（含目录请求回退到壳）独立 `no-cache`；304 响应同样携带 `Cache-Control` 与 `ETag`。`vhtml.Router`、`WrapUI` 与 CLI `FrameworkRouter` 注册 GET 对应的 HEAD 路由，`vhtml.min.js` 的 HEAD 返回 Content-Length 且无 body，HEAD 与 GET 的缓存/验证头一致。依赖 vigo `static.WithCacheControlFunc` / `WithSPACacheControl`。

- **启动/导航 timeline 与页面模板并行准备**：`src/timeline.js` 记录有界时间点（上限 512 条，覆盖 mount、module/env、模板请求、route commit），经 `window.__vhtml_dev.timeline` / `mark` 暴露，不保存业务对象；路由挂载时页面模板 `fetchUI` 与 layout 构建并行，setup 顺序与 error_redirect / 错误页语义不变。新增 `test/timeline.test.js` 与路由回归。

- **官方组件站点与导航**：新增 `/components` 官方组件介绍页与 `/c/:name` 示例路由；默认布局导航抽为 `<layout-header>` 组件，各介绍页移除自带 page-header。

- **合并 vhtml-ui，统一 `/v` 资源入口**：官方组件、示例、介绍页、组件测试与 Go `jsonform` 全部迁入本仓；`ui/` 根级提供组件，`ui/page/` 提供 vhtml 与官方组件介绍。运行时、组件、文档共用 `vhtml.Router` 的内容版本、ETag 与静态服务，宿主统一挂载 `/v`，入口为 `/v/vhtml.min.js`，组件仍按 `<v-xxx>` 懒加载且不进入运行时 bundle。CLI 与 scaffold 同步使用 `/v`。新版本许可证统一为 Apache-2.0，npm 发布面包含 `ui/`。

- **可选 manifest 依赖预载**：模块以静态 `manifest.json`（schema 1）opt-in，embed 启动时扫描 JS 与 HTML setup 的静态 import，在同一 URL 返回依赖提示；客户端并行获取 manifest 与原有 env 探测，对普通模块的 env/routes/模板 setup 图做去重、限额的 `modulepreload`，不提前执行或改变生命周期。缺失、超时、坏数据均回退原加载树；unsafe 不走宿主 DOM 预载。新增 Go/JS 回归、50 模块可控 RTT benchmark 与真实 UI 扫描 benchmark。

- **CLI 版本号与 package.json 对齐**：`cli/vhtml/main.go` 的 version 此前停在 v0.10.1（package.json 已是 0.14.0），改为 v0.14.0。

- **Textarea 固定行数与长单行折行**：`ui/input.html` 的 textarea 移除 `field-sizing: content`，默认按 `opts.rows=3` 显示并允许纵向拖拽；补 `width/max-width/min-width/box-sizing/overflow-wrap` 约束，避免长单行撑宽布局。组件 README 同步。

- **框架手册与技能发布镜像合并**：以 `ui/docs/SKILL.md` 为唯一上游，补齐 `back`/`canGoBack`、v-html 消毒、parked 路由、View Transition、链接预取、i18n 偏好订阅与渲染调度等现行能力，同时并入技能版已有的 `templateRef`/alias 校验辅助和 slot fragment 安全约束；`aic-skills/vhtml/SKILL.md` 改为整文件镜像并可用 `cmp` 核对。

- **原生 `select` 的 `v:value` 在 `option v-for` 异步重建后保持选中值**：`src/utils.js` 的 select 分支原先只把写 DOM 副作用放在单参 watcher 里，绑定值不变时 `options` 行销毁重建后选中项会被浏览器重置；现拆为双参 `getValue` + 回写回调（多选数组浅拷贝以跟踪原地增删），并用 `MutationObserver`（随组件 scope 自动断开）监听 option 子树与 `value` 属性变化重放选中态。新增 `test/vvalue_select.test.js` 3 例（异步整体替换、绑定先于异步选项到达、多选原地 push 与选项重建），`dist/` 已重建。

## [0.14.0] - 2026-12-17

- **依赖 vigo v0.9.0（破坏性）**：`go.mod` 从 vigo v0.7.4 升到 v0.9.0。vigo v0.9.0 删除了 `contrib/ufs`，仍在自己代码里 import `vigo/contrib/ufs` 的下游会被 MVS 一起抬到 v0.9.0 并编译失败，需先迁到 `vfs` / `vigo/static`。vhtml 自身的导出签名（`SpaConfig` 等）未变。

- **静态资源改用 `vigo/static`**：框架路由、`WrapUI`/`SPAHandler` 与 CLI dev 路由不再依赖 `vigo/contrib/ufs`——debug 磁盘直读改 `os.DirFS`（不再拒绝符号链接），embed 继续 `fs.Sub`，多层联合改 `static.NewMultiFS`，handler 经 `vigo.MountHandler` 挂载（看到相对挂载点的路径）。`embedETags` 的键改为 fs 路径（此前带前导 `/`，注入的 ETag 表实际从未命中）；`SpaConfig` 导出的三元组现在直接对应 `static.WithSPA`。

## [0.13.8] - 2026-12-16

- **资源缓存键版本化（`vhtml-version` 头 + `?__v=` 参数）**：embed 挂载点按内容哈希派生版本号并通过 `vhtml-version` 响应头下发；前端模块学到版本号后，同模块的 GET 请求追加 `?__v=<version>`——内容在该版本内不变，浏览器与 CDN 可直接长缓存，源站不按版本存多份（query 对源站无感）。跨模块引用用目标模块的版本号（`ModuleContextManager.versionFor` 按最长前缀匹配已知模块）。版本未知时（跨模块首次接触、debug 磁盘直读）走引导请求：一次性 nonce `?__vn=` + `no-cache`，保证回源并从当前响应头学到对方的版本号；模块失效（`clear` / `clearScoped`）后版本号标记为待刷新，重建时重新探测，不会继续用旧版本键请求旧内容。非 GET 的写入与信标请求不带版本参数；`templateRef` 剔除 `__v` / `__vn` 参数，保证组件 ref 与槽规则键跨版本稳定。debug 磁盘直读模式改发 `Cache-Control: no-store`（此前走 handler 默认的 max-age=600，改完刷新看不到）。新增 `test/versioned_url.test.js` 7 例（版本选择、nonce 引导、响应头解析与非法值、GET 与写入的 URL 区分、ref 稳定性、模板装载的已知版本与引导路径）；全量 421 项测试、生产构建与 sandbox 构建检查通过，`dist/` 已重建。

- **修复代理与自己的裸对象合并时清空数组字段**：`mergeIntoProxy` 现在识别 `oldValue` 代理背后的 target 就是 `newValue` 的情况并直接 no-op；数组分支不再先清空自身再从自身拷贝。该问题会在函数源 `v-for` 返回跨渲染缓存裸对象时清空组内 `blocks` 等数组字段。新增对象与嵌套数组自合并回归；全量测试、生产构建和 sandbox 构建检查通过，`dist/` 已重建。

- **模块沙箱与运行时测试对齐引导请求**：env.js 探测请求的 URL 现在带一次性 nonce（`?__vn=`），测试夹具改按 pathname 判定，不再按字符串后缀匹配。

## [0.13.7] - 2026-12-06

- **i18n 支持跟随系统与全局偏好订阅**：`$i18n.setLocale('system')` 只保存偏好；`getLocale()`、文案与 Intl 始终使用解析后的真实语言，新增 `getPreference()`、`subscribe()` 和 `refreshLocale()`。系统语言变化后由应用入口在 `languagechange` 中重解析；同一页面的模块共享偏好与订阅，同值修改不通知。新增 3 项覆盖中文/英文解析、Intl、跨模块订阅与系统语言刷新。**需重新构建 `dist/`（已重建）。**

- **复数回退不再因缺 `.zero` / `.one` 露出原始 key**：`t()` 在 `count=0` / `count=1` 且词条未定义 `.zero` / `.one` 时按 `.other` 回退（回归：跟随系统那批改动把条件收紧成直接取 `.zero` / `.one`，缺失时返回 key）。新增 1 例覆盖只有 `other` 的词条。

- **测试对齐 vhtml-ui 当前 dialog 契约**：`test/dialog_lazy.test.js` 此前锁的是 vhtml-ui v0.1.9 之前的 `.v-dialog-overlay` teleport 契约（现已改原生 `<dialog>` + `showModal()`），必然失败；改为锁「未打开零 DOM → 打开 showModal 并锁滚动 → 关闭保留元素并恢复滚动 → 销毁清理」。

## [0.13.6] - 2026-11-27

- **setup 静态 import 改并发加载**：`<script setup>` 的静态 import 此前在 `imports.js` 的 `parseImports` 里逐条串行 `await`——N 个 import = N 次串行往返（平台布局 `layout/os.html` 的 setup 有 17 个 import，首屏要串 17 个来回），且任何一次卡顿都会把整页拖住。现在改为并发加载（`Promise.allSettled`），绑定装配仍按语句顺序、报错仍取第一条失败语句（与串行语义一致；`allSettled` 避免其余请求的 rejection 变成未处理拒绝）。首屏少 16 个往返，暴露在网络抖动里的时间窗大幅缩短。新增 `test/import_parallel_retry.test.js` 1 例（并发耗时断言 + 三个绑定都正确）。

- **原生 import 失败重试一次（重试换 URL）**：`importNative` 原先只有 10s 硬超时且不重试——一次丢包 / TCP 重传（1+2+4+8s）就判死刑，整个布局挂载失败、页面停在白屏。现在单次预算 8s，失败后等 300ms 重试一次；重试**换一个 URL**（追加 `__vr=2`）——浏览器模块表按完整 URL 缓存，同一 URL 的 `import()` 会复用同一个在途请求，不换 URL 的重试等于继续等那个卡死的请求。只重试网络类失败（超时 / Failed to fetch 等），模块求值错误与 4xx 不重试；跨源 http(s)（CDN 三方库）不加参数。测试 3 例（超时后重试成功、两次都超时仍报 timeout、缺文件快速失败不重试）。

- **首 mount 失败降级为整屏可见错误页 + 「重试」按钮**：初始 deep link 组件 404 / **布局（layout）挂载失败**此前抛穿成 `navigation error`，整个应用停摆——屏幕上只剩一片空白（视觉静默空白，违反错误暴露契约）；降级页此前只是角落里的 `[Load Error] <path>` 小红盒，用户基本看不见。现在降级页是整屏浮层（深色底 + 白卡），写明失败环节（页面加载失败 / 布局加载失败）、失败路径与原始错误信息，并给两个出口：**「重试」**（新增 `RouterView.retryMount()`——销毁在显页后以 replace 重挂当前路由，与 `dropPage(活动页)` 同语义；先置空 `activePage` 以绕过 `#navigateTo` 的 already-active 短路）与「重新加载页面」。新增 `test/router_error_page.test.js` 2 例（页面失败 → 可见错误页 + 点重试恢复；布局失败 → 错误页指明布局与错误信息），`test/router.test.js` 的错误盒断言同步到新文案。**生效需重新构建 `dist/`（已重建）。**

## [0.13.5] - 2026-11-12

- **`v-html` 只在 `<div>` 上生效，误用直接报错**：`v-html` 写在 `<span>`/`<li>` 等元素上时指令不会被编译——属性原样留在 DOM 上，内容永远不渲染，且没有任何提示（表现为提示条只剩文字、图标消失、列表项空着）。现在编译期直接抛错并指明改用 `<div v-html>`；`vhtml check` 同步新增静态规则（非 div 上的 `v-html` 报 E 级 directive）。新增 `test/vhtml-directive.test.js` 3 例（普通元素报错、v-for 克隆元素报错、div 正常渲染）。**生效需重新构建 `dist/`。**

- **非法 alias 规则降级为告警，不中断模块初始化**：`addAlias` 遇到不合法的 alias（键是前缀却给了 `.html` 文件值等）原先直接抛错，整个模块初始化失败、页面空白。改为打告警并返回 `false`，其余规则照常注册；`addAlias` 现在统一返回是否注册成功。新增 `test/alias.test.js` 用例 1 例。**生效需重新构建 `dist/`。**

- **手册补充**：自定义组件不支持自闭合写法（`<user-card />` 会吞掉后续兄弟节点，`vhtml check` 可能漏报）；`$t(item.labelKey)` 这类动态引用静态 scan 看不见，需用 `_` 前缀保留键显式补齐双语。

## [0.13.4] - 2026-10-28

- **嵌套 `flushSync()` 与外层冲刷共享推进位置（修复）**：`flushUpdates()` 原先有重入保护——watcher 内再调 `flushSync()` 直接返回，由外层循环收尾；但外层用的是**本地 batch 快照**（`const batch = [...dirty]`），内层重入期间新增的 dirty work 会被排到下一轮，而内层已经消费掉的 handle 又可能在外层按旧快照再跑一次（重复执行），且内层返回时外层的「已处理到哪里」与内层不一致。现改为**外层与 watcher 内的重入 flush 共用同一份推进状态**（`flushBatch` 游标 + `flushRound` 计数）：内层返回前把当前 batch 的剩余项和新增 dirty work 一并排空，外层随后从同一位置继续——不重复执行、不漏执行。配套：① 游标**先推进再执行**（当前 watcher 的重入 flush 不会重新执行自己；内层若消费了后续 handle，外层也不会因本地快照再跑一遍）；② 冲刷期间新增的 dirty work 由当前同步 drain 直接接手，不再排队（`scheduleUpdate` 在 `flushing` 期间直接返回）；③ 级联超限错误标记 `err.vhtmlCascade` 后向外层传播——重入 flush 的错误会穿过当前 watcher 的 catch，标记后可继续向最外层调用方传播，保持级联超限 fail-fast，而不是降级成普通 watcher error；④ 手动/重入 flush 可能已排空此次调度时，旧回调不记一次空 flush。新增 `test/flush-sync.test.js` 4 例（watcher 内返回点能读到新 DOM、与外层共享推进位置不重复执行后续 watcher、不遗留空调度或虚增 flush 统计、仍共享 cascade 预算并向外抛错）。**生效需重新构建 `dist/`。**

## [0.13.3] - 2026-10-27

- **统一文档架构**：`docs/CHANGELOG.md` 上移至根目录 `CHANGELOG.md`；`docs/desgin.md`（拼写修正）→ `docs/architecture/overview.md`，模块运行时与模块沙箱归入 `docs/architecture/`，性能方案/结果与路线图归入 `docs/development/`；新增 [docs/index.md](docs/index.md) 文档地图，README 增加文档入口。
- **新增 `$sys.$vhtml` 与实例方法 `flushSync()`**。浏览器端响应式默认 rAF 批量（`reactive.js: schedule`），调用方修改数据后无法在同一任务读到新 DOM；虚拟列表这类「改行集 → 立即测量」的场景只能等下一帧，几何与 DOM 因此脱节。现开放内核已有的同步冲刷：① `reactive-core.js` 的 `flushUpdates()` 补重入保护（watcher 内调用直接返回，外层循环收尾）；② `reactive.js` 导出 `flushSync`；③ `index.js` 增加实例方法，并在根 runtime 的 `initialSys` 注入 `$vhtml: this`，组件树经 `$sys` 原型链拿到所属实例（不新增 window 全局，root.html 的 `window.$vhtml` 仍仅外部使用）。默认调度语义不变。新增 `test/flush-sync.test.js` 5 例（同步落地 / 幂等 / 重入 / 隐藏文档 / 实例继承）。

## [0.13.2] - 2026-10-26

- **落单 `v-else` / `v-else-if` 收口：清属性 + 一次告警**。`compileVif` 此前只在「作为链成员被消费」时清除指令属性——节点没有可依附的 `v-if` 链（链被普通元素打断，或同节点带 `v-for` 被 v-for 优先接管）时，属性会原样落进 DOM（`v-else=""` 恒挂在元素上），渲染上表现为“指令看着生效但永不切换”，且零诊断。新增 `dropOrphanElse()`，在 v-for 分支 / 同节点已带 v-if / 链已结束三处调用：只删属性 + `console.warn`（按标记内容去重、上限 200 条，避免分支拆建时刷屏），**渲染语义不变**（设计口径：`v-if`+`v-for` 可组合，但不接受 `v-else*`）。新增 `test/vif_chain_element.test.js` 11 例（元素分支与 template 分支行为对齐、根级直挂、v-for 行内、相邻两链、空态互斥、修复后的两种嵌套 template 形状、rAF 批量语义（微任务阶段陈旧/一帧后更新）、落单属性清理与去重、v-for 优先级），全套 380 绿。
- **`$watch` 对外契约改为幂等取消函数**（`runtime-watch.js: publicWatch`）。setup / 生命周期脚本的 `$watch` 此前把内部 watcher handle 直接暴露给页面，而编译器 teardown 依赖 handle 走 `Cancel`——页面拿到的是一个不可控内部对象，也没有“已取消 / scope 已释放”的保护。新增 `publicWatch()`：注册仍走 `scope.queueWatch`（setup 期入队；已取消或 scope 已 disposed 则注册阶段直接跳过，不留孤儿 watcher），对外返回 `unsubscribe()`，可重复调用；内部 `watch()` 继续返回 handle（编译器契约不变）。新增 `test/runtime-watch.test.js` 3 例（内部 handle / 幂等取消 / 入队前取消不注册）。
- **页面 title 插值补 `$t` 作用域**（`router/page.js: titleScope`）。`title` 的求值作用域只有模块服务（runtime），而全站页面标题写的是 `{{$t('...')}}` → `Unknown identifier "$t"`；且 `activate()` 第一步就是 `updateTitle()`，此时页面实例 runtime 还没就绪。`titleScope()` 在拿不到 `$t` 时回退到 `ownerView.runtime`，再不行就补一个 `$t → $mod.$t` 薄封装，其余作用域语义不变。
- **redirect 落点按路由表口径重解析**（`router/view.js`）。`replace()` 的 redirect 分支此前沿用发起方 `options`：地址栏停在被重定向前的路径（刷新又落回该路径再回落一次，观感像整页刷新），落点还会按发起方模块的挂载点解析（匹配不上 → catch-all → layout 重建）。改走 `#redirectOptions(options)`（带 navigationPrefix + commit），与 `#navigateRedirect` 同口径。

## [0.13.1] - 2026-10-23

- **anchor href 也过 `sanitizeUrl`（复审批次 8 立项 B1）**。`resolveStaticUrlAttr`/`resolveDynamicUrlAttr` 此前把 anchor href 分流到 `resolveAnchorHref` 而绕过 `sanitizeUrl`——平台组件与 skill 包（非片段路径，不过片段闸门）里的 `<a href="javascript:…">` / `data:text/html` 原样保留，一按即在页面 origin 执行。现在 href 先中和（`about:blank`）再走路由解析，与 img/src 等其它 URL 属性同待遇；路由逃生口 `@` 与正常路由链接不受影响。连带语义调整：片段里的危险 href 由「闸门拒装」改为「parse 期中和」（与批次 8 确立的 img/src 先例一致）；闸门 URL 检查保留为编译器不管的属性（`background`/`xlink:href`）的兑底。测试：router.test.js 新增 1 例（危险 href 中和 + 正常链接不受影响），slot-override.test.js 闸门口径用例改写（中和断言 + background 活口）。367 绿。

## [0.13.0] - 2026-10-22

- **片段样式作用域收紧 + 危险 URL 闸门 + alias 首段索引修正（复审批次 8）**。① 片段（用户空间内容）的 `<style unscoped>` **不再原样注入**——一律按片段自身 ref 走 vcss 作用域化（此前 unscoped 片段样式是全局 CSS，可改平台整页外观）；片段样式禁 `@import`/`@charset` 与外链 `url(http…)`（片段不得出网拉全局样式），命中即装载失败（错误占位可见）。② 纯结构闸门 `fragmentPurityProblem` 补 URL scheme 检查：`href`/`src`/`action`/`formaction`/`xlink:href`/`poster`/`data`/`background`/`srcset` 里的 `javascript:`、`vbscript:`、`data:text/html` 一律拒（此前只查元素/属性名；anchor href 不走编译器 `sanitizeUrl` → `<a href="javascript:…">` 一按即在页面 origin 执行，闸门是用户空间这一层的唯一防线）。③ `matchAlias` 的 alias 首段索引此前恒不生效（`aliasIndexes.has(table)` 与 `aliasIndexOf()` 互为前提 → 永远走 `Object.keys` 全表扫描），改为直接用索引（WeakMap 挂表对象，copy-on-write 换表即重建）→ 标签解析不再每次全表扫描。④ host-only API 增 `templateRef` / `normalizeAliasKey` / `normalizeAliasValue` / `isValidSlotName`（供 aic profile 装载层同源校验，避免两边各写一份规则漂移）。新增 4 例（索引命中、片段 unscoped 作用域化、`@import`/外链拒绝、危险 URL scheme 拒绝）。

- **`addSlotOverride`：vslot 模板替换（V2，aic/docs/profile.md §2）**。host 特权注册口（仅根模块 env，isolated 桩抛错）：`addSlotOverride(component, slot, url, {mode})`——匹配键 = 宿主组件运行期实际 ref（`templateRef` 迁入 url.js 共用：去 `.html` 留 query）；槽名限 `/^[a-zA-Z0-9_-]*$/`（`\n` 是规则键分隔符，含换行的槽名可撞键）；`url` = **平台根绝对**路径，注册期解析成绝对 source（同一规则在任何消费模块下都指向同一文件），缓存键/样式释放键/解析源三者统一用它（原先按消费方模块解析 → 同一 url 在不同模块落点不同，且释放按原始 url 建键 → 永不命中，`<style>` 残留）。`mode=override`（默认）= profile 片段 > 父传投影 > 组件原生 fallback，`soft` = 投影 > 片段 > fallback。片段 = 惰性模板（复用 parser，不走 prepare——setup/script/heads 永不执行），按**根模块**上下文解析（与消费方无关）；`<style>` 走片段自身 ref 的 vcss 作用域注入（拍板：非宿主作用域）；纯结构闸门 `fragmentPurityProblem` 按 vhtml **真实指令面**判定（`{{}}` 插值、`:x`/`@x`/`v:x`、`v-if`/`v-else-if`/`v-else`/`v-for`/`v-show`/`v-html`/`v-whitespace`、`vbind`/`vslot` 绑定，内联 `on*` 处理器，`iframe`/`object`/`embed`/`form`/`base`/`meta`/`link` 主动内容）——`v-model`/`v-bind`/`v-slot`/`v-cloak` 在 vhtml 中并不存在，不列入黑名单。片段失败（闸门拒装/文件缺失/解析失败）**记住失败态**（不再每次重渲重试）并给**错误占位**（`.vhtml-slot-error`，`role="alert"`），不静默回落（对齐 profile.md §6 第 14 条）。`parseSlots` 状态机扩 override/soft 两档；注册表 `slotOverrideVersion` 响应式版本号（片段就绪自动重渲）；`removeSlotOverride` 与 `moduleManager.clear()` 经 `fragmentRelease` 钩子释放片段样式（ResourceLoader 引用计数，组件共享样式不受影响）；`clear()` **保留同一个 Wrap** 只 bump 版本（换对象 → 已挂载出口的 watch 永不再触发）。isolated/unsafe 模块不解析。alias 与 slot 对同一组件互斥（组件被 alias 整体替换后旧键永不命中）。新增 `test/slot-override.test.js` 九例（三源优先级/自动重渲/样式释放/纯结构闸门/指令面单测/注册表 CRUD/失败占位与不重试/clear 释放）。
- **破坏性：`addAlias` 键 URL 化**。键从「首段字母前缀」改为标签推导的逻辑路径（`<ai-box>` → 候选 `/ai/box`）：`.html` 结尾 = 精确文件键（与候选+`.html` 全等匹配），否则 = 目录前缀键（段边界最长前缀匹配，`/ai` 不命中 `/aix`）；值 origin 绝对（`/` 或 `https://` 开头），前缀键配目录值、精确键配 `.html` 文件值。命中优先级：精确 > 最长前缀，同具体度按表档 primary > scoped > global；**根模块（scoped=''）起同样查表**（此前跳过，profile 规则要对根页面生效的前提）。新增 host 特权档注册口 `addPrimaryAlias`（仅根模块 env 可用，profile 规则通道，见 aic/docs/profile.md §1）；unsafe/isolated 模块不查表、isolated env 注册口抛错。`getAliases` 改返三档表 `{ primary, scoped, global }`（不再合并），命中判定统一在 `matchAlias`（module.js），归一化函数注册与查表共用。迁移：键 `'ai'` → `'/ai'`；读合并表的调用方改按档取。新增 `test/alias.test.js`（归一化/边界/优先级/三档/根模块回归/unsafe 旁路）。键归一化补齐：拒绝空段（`//`）——否则造出永不命中的哑规则。

## [0.12.1] - 2026-10-10

- 非活动页（缓存页/已退场实例）通过 `setQuery`/`setParams` 同步 location 时，若它的 `routeState` 已落后于当前路由（旧快照），直接丢弃：后台页不得把主路由拽回自己那一跳（此前会真的导航过去，表现为“返回又被改回去”）。

- `$router.back(fallback?, data?)`：没有上一级可回时落到 `fallback`（默认 `'/'`，走 `replace` 不新增历史条目；传 `null` 保持旧的「没得回就什么都不做」语义）；新增 `$router.canGoBack()` 作为判定依据。判定只看 vrouter 自己的栈：memory history = 栈位置 > 0；browser history = 当前历史条目自带的应用内层级（vhtml push 时写入 `state.__vhtmlDepth`，层级随条目走，后退/前进/刷新都准）> 0——不用 `history.length`（它含应用启动前的条目，会把用户带出应用）。

## [0.12.0] - 2026-10-07

- 原生未定义标识符告警增加来源 URL、相关表达式/脚本片段、组件信息与检查提示，按来源和代码分别去重并限制去重记录数量；同步登记 `__vhtml_dev.errors`（`kind=identifier`、`severity=warning`）。异步 setup 回调保留原始脚本来源，脚本行号不冒充 HTML 行号。修复把合法 `undefined` 和已声明未赋值的全局属性误判成缺失变量。

- 模板缓存合并为按 URL 登记的单记录，删除双 Map 和全局模板 epoch；修复局部清理误伤其他在途加载、依赖准备结束返回旧描述符及继续执行后续脚本的问题，保留 keepLive 语义。
- env/routes/setup 静态与动态 import 共用原生加载、缓存穿透和超时入口；保留各入口的路径解析规则。
- 删除无调用方的 mergeModulePatch、createScopeProxy 旧别名和仅测试使用的 loadEnv 分支；测试改走正常模块初始化路径。

- 模块登记合并初始化 Promise、别名及执行器，以记录身份失效取代多张表和模块全局 epoch；旧 env 不能污染新记录，发现阶段复用 env 探测并释放响应体。
- 每个组件只保留一个 VM 执行上下文，临时列表数据随调用传入，修复已移除行的执行上下文长期保留。
- 原生/隔离绑定共用样式快照、diff 与 DOM 属性写入，修复嵌套 style 不响应和用户编辑后的 input 值不更新；保留静态样式。
- unsafe 路由守卫使用纯数据快照及 VM 内 next，修复宿主 matcher/回调无法跨边界导致导航失败；内联路由也经模块执行器处理。
- 模块统一持有并释放资源，VM 仅报告致命错误；移除双向 dispose 回调，补齐装配失败与清理异常的回收回归。

- 资源地址与模板缓存键统一为规范绝对 URL，加载、scopeOf、失效共用解析规则；删除多套前缀推断。
- 原生/隔离执行器共用 AST 和作用域查找语义；env 初始化绑定模块上下文，诊断随 runtime 传递，删除全局加载栈与编译上下文。
- 模板解析与依赖准备分开，env/head/routes 通过模块执行器加载。挂载 Promise 统一传递成功与失败；parseRef 固定 options 参数，双向绑定仅支持静态路径。
- 路由构建使用页面私有目标状态，提交前不修改当前页面状态；删除共享 current 的回滚流程。

- 明确 JS 与受控能力为隔离边界，保留共享 DOM/CSS，不引入 Shadow DOM。模板与动态 DOM 共用元素规则，属性/样式共用组件归属和异步写入代次；拒绝静态 preload 等未提供的资源入口。
- 模块正常/异常终止统一回收网络、监听器、观察器、GPU 与引擎；修复 DOM 句柄累积、空响应/丢弃响应占用连接名额及销毁后迟到资源写回。

- 新增 SVG 与 WebGL1/2 受控适配，统一 SVG 引用、DOM 克隆、GPU 句柄和资源配额；补齐 URL、模块 location 与常用 DOM 能力。增加 D3、ECharts SVG、Three.js、jQuery、Axios 与工具库的真实兼容性回归。

- unsafe 模块新增通用 HTML DOM 与 Canvas 2D 接口，虚拟 document、事件和观察器支持模块内第三方 UI 库；增加真实 ECharts / Chart.js 验证及库实例销毁检查。

- unsafe 只来自后端首次响应头；删除组件 unsafe、restrictedFetch 和原生函数黑名单。
- 新增原生/QuickJS 执行器与统一模块资源服务，共享响应式内核、EventBus、i18n；接入模块脚本、import、事件、绑定及受控 DOM。
- fetch、XHR、WebSocket、EventSource、Beacon 使用模块前缀和统一地址限制；HTML/CSS/图片资源在进入浏览器前检查。
- 构建产物改为入口与按需加载分片，部署完整 dist。能力边界及限制见 [模块沙箱](docs/architecture/module-sandbox.md)。


本项目的所有重要变更都将记录在此文件中。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.0.0/)，
并遵循 [语义化版本](https://semver.org/lang/zh-CN/spec/v2.0.0.html)。

## [0.11.3] - 2026-09-23

### 变更
- 维护性发版（无功能变更）：生态版本基线同步。

## [0.11.2] - 2026-09-22

### 变更（破坏性）
- **导航前缀兜底改为路由表空间**：`resolveNavigationPrefixInfo` 第三分支从「发起方 `$mod.scoped`」改为「`#routePathPrefix`（routes.js `path_prefix`，默认 = vrouter 所属模块挂载点）」，source 标记 `$router.path_prefix`。`#routePathPrefix` 初值由 `''` 改 `null` 以区分「路由表尚未加载」与「空间就是根」（getter 仍返回 `''`）；未加载时（挂载期先建 history）退回 vrouter 自身模块挂载点，与 `reloadRoutes` 的 `path_prefix` 默认值同源。修复跨模块导航：库组件（vhtml-ui 侧栏，模块挂在 `/v`）在宿主（vbase，挂在根）的 vrouter 里 push 相对路径被拼成 `/v/keys` → catch-all 404。三层优先级链不变：`$router.prefix`（实例声明）> 发起方 `$mod.router_prefix`（模块声明，agent UI `/agents/{id}` → `/a/{id}` 的唯一动态通道）> 路由表空间。
- **重定向 / 守卫落点按路由表空间解析**：新增 `#redirectOptions` / `#navigateRedirect`，`route.redirect` 与 `beforeEnter` 的 `next(path)` 不再原样继承发起方 options：`navigationPrefix` 取 `#routePathPrefix`（落点是写在路由表里的路径，属于路由表自身空间）、`preserveTargetPath: false`（落点要正常参与前缀解析）、`commit: true`（修正挂载期重定向后页面已换、地址栏停在原路径）。

### 新增
- **`router.test.js` 导航前缀三层用例**：跨模块 push 落在宿主路由空间（含 `path_prefix` 非根形态）、`$mod.router_prefix` 与 `vrouter[prefix]` 逐层优先、`@` 逃生口跳过全部前缀层、守卫落点不继承发起方前缀；`createRouter` 支持第四参（`attrs` → vrouter 属性，其余键 → 路由模块字段）。

## [0.11.1] - 2026-09-17

### 性能与修复（R0–R3）
- 普通 raw 通过弱缓存取得稳定代理与 DataID；跨属性、数组、组件共享字段通知，循环数据惰性包装，`Wrap(proxy)` 幂等。读路径不再把代理与 DataID 写回 raw。
- 作用域 root 移入独立包装元数据，迭代、slot 与模块不共享父级；显式 root 重绑使继承依赖重新收集。描述符、本地 define 与继承赋值语义保持。
- 修复低精度浏览器时钟下短随机 DataID 碰撞；增加运行时递增序号，避免万行列表少量误重建。
- `v-for` 等价顺序/值快路径跳过逐行调和；保留函数源 raw 的位置合并和重复条目语义。前插同一 raw 时保留旧节点、组件、焦点与选区。
- `$scope.requestAnimationFrame/cancelAnimationFrame` 托管帧任务；timer/rAF 自然完成即退出 pending，取消或销毁清空业务回调。新增数值诊断与回归页，结果见 [实施报告](docs/development/performance-refactor-results.md)。

### 性能（V1–V4）
- 响应式依赖双向登记，每次求值解绑过期依赖；`Cancel` 立即退出 dirty/依赖集合并释放目标、回调和返回值。分支销毁同步移除父 scope 的清理入口，scope 终态清空队列、生命周期和宿主引用。
- DOM 移除兜底改为每个 VHTML 根一个 Set 队列，共用 rAF/定时器并合并祖先候选；保留同帧移动和路由缓存，destroy 撤销排队任务。
- 模板缓存/编译前清除普通注释（递归 template.content），保留结构锚点与 `vhtml:keep` 注释；空 v-if 不再生成隐藏 div。新增显式 `v-whitespace="compact"` / `"preserve"` 规则，默认保留空白。
- 每个插值文本节点共用一个 watcher，保留原始文本空白；class 比较 token 集合，style 按规范化属性 diff，相同结果不写 DOM。修复动态 class 删除同名静态 class、style 原地删除字段和带引号分号/`!important` 解析。
- 增加数值型 `__vhtml_dev.stats.dependencyEdges` 和 `__vhtml_dev.perfStats` 诊断，无全局 effect/节点强引用登记表。验证方法与浏览器对照数据见 [性能说明](docs/development/performance.md)。

## [0.11.0] - 2026-09-08

### 变更（破坏性）
- **组件生命周期重新设计（状态机显式化）**：实例状态机 `setup → building → mounted → disposed`，`active` 为叠加在 mounted 上的布尔子态。核心修复 = v0.10.0 导航 staging 化引入的语义漂移：plain `<script>` 与 `active('mount')` 此前在「构建完成」触发（页面游离构建时宿主未连接），现统一收口到 **`tryMount()` 资格制迁移**——`building ∧ 宿主已接入文档` 才执行 plain script 并做激活判定。契约上下文无关：路由页（staging 构建）与动态组件（原地构建）的脚本都保证 `$node.isConnected === true`。挂载钩子两个触发源：`Page.attach()` 树遍历 flush（确定性主路径）+ 新增 `connection.js` 窄连接观察（仅 pending 时挂 MO，覆盖外部游离宿主插入/嵌套路由 staging commit 等框架外接入点）。作废导航零脚本副作用（脚本从未执行，setup 外部副作用不回滚，框架托管资源经 dispose 回收）
- **激活资格单一决策点 `reconcileActivity(reason)`**：`active ⟺ mounted ∧ connected ∧ 路由分支当前 ∧ 文档可见`。路由（`setRouteCurrent` 树维护）/连接/可见性任一变化重算资格做迁移；取代 visHiddenScopes 集合追踪（旧机制覆盖不了 hidden 期间首次 mounted 的组件，复显漏激活）
- **scope 公开面改名**：`scope.state`（'created/active/inactive/disposed'）→ `scope.phase`（'setup/building/mounted/disposed'）+ `scope.active` 布尔；`scope.activate()/deactive()` 移除（迁移唯一入口 `tryMount()` + `reconcileActivity()`/`setRouteCurrent()`）
- **`@mounted` 事件整套机制删除**（init 时代遗留，生命周期重设计后冗余，全仓零使用）：`compiler-attrs.js` mounted 分支、`index.js` `_onMountedRun`/`vdelay`/`_delayCache`、`lifecycle.js` `runMountedHandler` 全部移除；VHTML 实例 MO 不再处理 addedNodes（只保留 removedNodes 销毁兜底）；`slots.js` owner 未就绪重试迁移到 `whenConnected`（一次性登记取代常驻重试，修复重复接入叠加 watcher 的旧缺陷；接入后仍无 owner 显式警告）

### 契约成文（SKILL.md Script Types 章节重写）
- 跨实例无顺序保证（子组件异步挂载，两个时代皆然）；同实例 plain 先于 active
- 调用序非完成序：plain → active 不等待脚本内 await
- `$refs` 弱保证（慢子组件可能未就绪，访问需判空）
- 测试 `test/lifecycle_mount.test.js` 7 用例：staging 页 connected 断言、作废导航零执行、缓存重入 active(route)、v-if 双上下文一致、hidden commit 的 script/active 分离、dispose 抗错、disposed 后 cleanup 立即执行

### 新增
- **`clearScoped(prefix)` 按 scoped 前缀清缓存**：模块磁盘内容变更后运行时刷新——不清页面、不整站 reload。`templateLoader.clearScoped(prefix)` 清模板描述符/在途 fetch/head 注入样式（`style[vref]` 节点真移除，旧实现永久驻留）/同前缀模块上下文与别名；前缀匹配整段边界（`/a` 不撞 `/a2`），支持绝对 URL scoped 与本源 origin 双键形态，文件级 prefix（`…/x.html`）兼容描述符级键，空前缀 = 全部。语义 = invalidation 非 HMR：已存活实例照旧运行，之后加载用新源；reload = clearScoped + 重访路由。另有 epoch 守卫：clear 时在途 fetch 完成的结果丢弃，不回流缓存。`manager.clearScoped` 为模块层对应物（modMap/_aliasMap 前缀清除，空前缀 = 全部模块上下文；globals 是全局层不动）。`clear()` 全清补上原缺失的样式回收。**`clearScoped(prefix, {keepLive})`**：只清描述符/在途 fetch/穿透令牌，保留模块上下文与 style 节点——适用有存活持有的 scope（根模块：常驻 layout 把 $os 类服务注册在根上下文、存活页面的 style 节点不随重建恢复；全清会丢服务且全站掉样式，实测中招）；样式去重键 vref::CSS文本 内容寻址使保留旧节点基本无害（CSS 变更追加新节点居后胜出，未变更去重命中；边角=被删规则残留旧节点）。页面树整体 dispose 的 scope（skill 页）勿用，要重跑 env.js 刷 langs
- **`templateLoader.scopeOf(url, runtime)` + `VHTML` 实例暴露 `templateLoader`**：reload 流按模块根刷新——`scopeOf` 反查已缓存描述符的 `scoped`（未缓存返回 null），调用方 `clearScoped(scopeOf(...) ?? url)` 即整包页面+子组件全失效（文件级清漏子组件）；**双键查找**（runtime 模块路径键 + 裸路径键）——fetch 发起方模块路径（vrouter 宿主）与页面解析后 runtime scoped（响应头模块根）常不一致，单键公式拼双前缀键必 miss（4000 实测：reload 退回文件级清、子组件旧样式残留，本修复验证通过）；实例属性 `window.$vhtml.templateLoader` 让宿主页面拿到与运行时同一单例（生产 bundle 直接 import `/vhtml/src/loader.js` 是另一份独立模块实例，清不到本缓存）
- **`SpaConfig(router, uiFS)`**：导出 SPA 壳的 `ufs.WithSpa` 三元配置（root.html 名、内容、scoped resolver），供"文件优先 + 目录/缺失对浏览器导航成壳"协商语义的 UFS handler 直接挂载（首个用途：aic `/fs/cloud` 文件服务——其 FS 是用户 UFS，壳内容必须显式传入，content=nil 会让 handler 去用户 UFS 找 root.html 必失败）。`SPAHandler` 是其成品 handler 封装（行为不变，仍含 env 响应头）。调用约定同 SPAHandler：须 UI 属主包直接调用（debug 按调用方目录磁盘直读）；壳内容在配置构建时一次性读入，debug 下改 root.html 需重启才反映到该挂载点

### 修复
- **dispose 抗错强化**：cleanup/生命周期回调逐个 try/catch 隔离，单个抛错进错误登记表（kind='lifecycle'）不阻断剩余回收（旧实现 `cleanups.splice(0)` 循环会被异常打断）；disposed 后 `addCleanup` 立即执行（异步脚本善后注册不泄漏）；dispose 撤销 whenConnected 登记
- **ESM import 吃浏览器原生模块缓存致 reload 拿不到新 JS（clearScoped 第三层根因）**：script setup 静态 import、动态 `await import()`、`env.js`、`routes.js` 全走浏览器原生模块表——按完整 URL 永久缓存（文档级），无任何 Web API 可驱逐，`clearScoped` 清描述符/模块上下文管不到它。表现：改任何 .js（平台 `/os/*.js`、`/assets/libs/*.js`，skill 的 `lib/*.js`、`env.js` 本身）后窗口 reload 的 HTML 是新的、import 绑定的 JS 全是旧模块，只有整页刷新才更新。修：新增 import 穿透令牌（module.js `importEpoch`/`bumpImportEpoch()`/`withImportBust(url)`）——`clear()`/`clearScoped()` 递增令牌，四个 import 点（imports.js 静态与动态重写、module.js env.js、router/view.js routes.js）在令牌非 0 时给同源 URL 追加 `?__ve={n}`（新 URL = 新模块表条目，强制网络重取；服务端对 query 无感，etag 协商仍生效）。外部 http(s)（CDN）与 blob:/data: 不穿透；跨令牌同文件并存两个模块实例（旧页面实例持旧引用），与 invalidation 语义一致。动态 import 的令牌在 parseImports 重写时烘焙（清缓存后必重编译，烘焙值恒为当前代次）。测试 `test/import_bust.test.js` 7 用例。注意：运行中的 tab 若在本特性之前加载框架，需一次整页刷新才能装上本修复。覆盖边界：穿透只覆盖四个框架 import 点——被穿透模块内部的原生相对 import（如 page_fs.js 里的 `import './fsops.js'`）按 URL 规范解析时基址 query 被丢弃，落到无 __ve 的干净 URL 仍命中模块表旧条目，改这类传递依赖仍需整页刷新
- **模板 fetch 吃浏览器 HTTP 缓存致 reload 失效（clearScoped 第二层根因）**：描述符缓存清掉后，重建 fetch 不带 cache 选项，被浏览器启发式缓存直接喂旧文件（实测：改盘上 skill 文件 → clearScoped + dropPage → 页面仍是旧内容；同 URL `cache:'no-store'` 拉取则含新内容）。修：`fetchFile`/`fetchUI` 的 fetch 统一加 `cache:'no-cache'`——与服务端协商（etag/Last-Modified），不直接吃本地缓存；未变更 304 由服务端 etag 消化，成本不增
- **首 mount 页面加载失败白屏杀全站**：组件 404 时 `Page.build` 抛穿 → `#stageNavigation` 重抛 → `mount()` rejection 无人接 → 整个应用白屏（视觉静默空白，恰违错误暴露契约）。修：无在显页面（首 mount）时降级为错误盒页照常 commit（`Page.buildError`——`[Load Error] <htmlPath>` 红盒 + 布局外壳挂载 + `errors` 登记表 `navigation` 项 + console warn），应用存活；在应用内导航失败语义不变（保留当前页 + 登记表，`#swallowNav` 吞 rejection）。`error_redirect` 优先级高于该降级。实测场景：aic skill 包页面客户端子路由刷新（/skills/{id}/abs）组件 miss 不再白屏
- **data: URL 被 scoped 前缀化致内联资源失效**：data: 是内联非网络资源（img src、fetch(dataURL)），三处 scoped URL 解析（loader normalizeFetchUrl→resolveScopedUrl、模块 mod.fetch、restrictedFetch）此前当普通路径加前缀变成包内 404 请求。修：三处一律透传（loader/模块层与 blob: 同语义；模板属性层 sanitizeUrl 仍拦截 data:text/html 防注入，安全分层不变）。测试 `test/scoped_url.test.js`

## [0.10.4] - 2026-08-31

### 新增
- **`SPAHandler`（WrapUI 抽离）**：壳 handler（root.html 模板 + scoped 注入 + env 响应头 + embed 内容哈希 etag）原封在 `WrapUI` 闭包内，动态文件路由无法复用；现抽为导出 `SPAHandler(router, uiFS, args...)`，`WrapUI` 委托之（行为不变）。调用约定同 WrapUI：须 UI 属主包直接调用（debug 磁盘直读取调用方目录）。用途：aic/skills 包文件路由与 SPA 页面同址，文档导航直达 .html 时由包文件路由回落壳（组件 loader 带 X-No-Fallback 重取走原样分支）

### 修复
- **embed 前端 ETag 陈旧缓存（生产 304 假命中发旧内容）**：go:embed 文件 mtime 恒为零，vigo 默认 etag（size+mtime）退化为纯尺寸函数——文件同尺寸修改后 If-None-Match 仍命中旧 etag，304 返回旧缓存（embed 部署升级后浏览器不更新，实测中招）。修复：init 新增 `embedETags()`——启动对 embed FS 全量 Walk 计算 sha1 内容哈希表（map[路径]quoted-etag，文件本在内存成本可忽略），经 vigo 新增 `WithETagCache` 注入 Handler；vhtml 自路由与 `WrapUI` embed 分支两处接入。debug 磁盘分支不注入（mtime 真实且需随编辑实时变化，注入反而冻住 etag）。依赖 vigo ufs 同步修复（resolveSpa etag 改内容哈希）

## [0.10.3] - 2026-08-29

### 变更（破坏性）
- **`$message` 移出内核**：`src/vmessage.js` 删除，改由 vhtml-ui 提供——vhtml-ui env.js 经 `all.define('$message', vmessage)` 注册到 manager.globals（守卫读防多挂载点重复 define），应用根 env.js 装配 `all.loadModule("v")`（须先于 vbase 装载）。模板/脚本调用面零改动（`$message` 经 $mod root 链回落解析）；`$sys` 暴露面同步收窄。docs 示例页（examples/runtime_smoke/preview）改用内联实现，docs sys 表标注来源。

### 变更
- **AOT 行模板计划化评估后撤回（实测收益不成立）**：v-for 行计划化（buildRowPlan/instantiateRowPlan）落地后同日撤回——结构编译耗时占比 62-92% 的大头是绑定安装/DOM 而非行分发，真实语料 full 200 行实测持平偏负（63.5ms vs 57.9ms），仅纯结构行 -40% 无实际场景；且 instantiateRowPlan 对 compileVif/compileNode 逐行镜像带来永久双份维护债（落地期间已产生 3 个镜像漂移 bug）。撤回后 `__vhtml_dev.compileStats` 保留 5 项轻量诊断（nodeCompiles/nodeMs/codeCompiles/codeMs/vforLines）。教训：编译优化立项前必须把「分发开销」与「绑定安装/DOM」在计时上拆开测量。

## [0.10.2] - 2026-08-28

### 新增
- **`vhtml check` 静态检查命令**：AI 写 UI 工作流的静态保障——模板内每个候选表达式仅编译验证不执行（零副作用）。复用新剥离的纯编译核 `src/compile.js`（compileCode/stripComments/编译缓存/编译上下文自 sandbox.js 迁出，零 DOM 依赖，浏览器与 node 检查器共用同一文件，检查语义 = 运行时语义）。能抓：表达式语法错误、指令拼写（`v-fo`）、vslot 名称配对、模板结构错误；不能抓：语义（未定义标识符静态静默）。受支持输入 `*.html`；无 node 环境明确报错（exit 2）不静默通过。text/JSON 双输出（JSON 供 agent 消费）。

### 修复
- **只读锁 sloppy 静默**：组件代码经 `new Function` 编译为非严格模式，对描述符锁属性赋值曾静默 no-op 且不进错误登记表；Wrap set 陷阱 `Reflect.set` 返 false 时显式 throw TypeError（含 getter-only 访问器）——fail-fast 不依赖调用方严格性。
- **recordDefine 顺序**：登记表先于 defineProperty 执行，锁属性再 define 抛错时留幻影条目；改为执行成功后才登记（$mod.define 与 manager.define 两处）。
- **defineRegistry 不随 clear() 清空**：manager.clear() 增 `defineRegistry.length = 0`（原数组引用，__vhtml_dev.defines 同步清空）。
- **并发模块加载单槽错配**：await 交错时 `_loadingMod` 单槽错配 recordDefine 归属、误抑制 outside-env 警告；改 `_loadingStack` 数组 + 栈顶 getter，loadEnvConfig push/pop 自平衡。
- **嵌套 v-for 触发 observer 兜底 dev 警告**：`<template v-for>` 多根行内嵌 v-for 时 compileVfor 的 replaceWith 未 dispose 行根（刚挂 boundary 实例）→ MutationObserver 兜底回收报警告；修复为替换前 `disposeRuntimeSubtree(dom)`（实例尚为空壳释放安全；常规流程无实例幂等空转）。

## [0.10.1] - 2026-08-28

### 新增
- **`defineProperty` 原语（reactive.js 导出）**：`Object.defineProperty` 的响应式增强。普通对象 = 纯 defineProperty 语义（descriptor 默认值 configurable/writable/enumerable 全 true，重复 define 覆盖）；Wrap proxy 新装 key = 描述符安装 + 通知（key 通道 + 对象 `''` 结构通道）；已有 own key（数据语义）= 赋值语义（覆盖+通知）；带 get/set = 描述符语义——getter `this = 代理`、体内读字段注册依赖，setter 写入经 Wrap set 陷阱通知。显式目标写入永不触发 root 链穿透。
- **$mod 二级对象树**：模块 `$mod`（本地条目）→ root 链 → `manager.globals`（全局层，per-page `Wrap({})`）。本地 miss + 全局命中 → 读穿透（响应式）；赋值写穿透（全局命中写全局、都没有建本地私有）；`$mod.define` 显式本地（可遮蔽全局同名键），`manager.define`（env.js 第二参 `all.define`）显式全局。框架内置件（scoped/$bus/$i18n/$t/fetch/restrictedFetch/define）装配期 define 锁只读。`__vhtml_dev.defines` 登记表（name/target/opts 摘要）。`manager.define` 在 env.js 装载期之外调用打 dev 警告（装载顺序不变式：组件编译恒晚于 env.js，先读 miss 后 define 的模板不重估）。

### 变更（破坏性）
- **addWrapper 整套机制删除**（module.js ~40 行 + loader 透传 + `entry.applied` 占位 + 三段时序注释）：跨模块共享从「逐模块复制引用」改为 globals 动态回落，时序窗口（晚注册漏注/双写/去重占位）机制性消失。aic/vbase/aiv/rses env.js 全部迁移（6 平台服务 + `$auth` → `all.define`；`$local`/`$err`/`$fetch` 等保持本地 define 不扩大共享面）。
- **lockProperty 删除**：只读语义并入 define 描述符锁。
- **router_prefix 兜底清理**：删除 aic/aiv/rses env.js 三处 `mod.router_prefix = mod.router_prefix || $mod.scoped` 兜底 wrapper（真实语义是压平到树根 scoped；view.js `!== undefined` 守卫使删除后自然回落自身 scoped）；`$router.router_prefix` getter 改名 `$router.prefix`（无别名）；`aic/agents/env.js` 的 `$mod.router_prefix`（/agents→/a 映射，全仓唯一真实设置者）保留；rses `loadModule("aiv")` 遗留路径删除（aiv 已并入 aic）。

### 修复
- define-on-existing-key 遇 Object.is 相同值时 set 陷阱早退导致内置件锁未生效：内置件改在 raw 对象装配期 define（纯语义），wrap 后再绑 `define` 自身。

### 新增
- **响应式系统全新重写（破坏性）**：Effect handle（对象身份）取代全局数字索引——`Watch` 返回不透明 handle，`Cancel` O(1) 幂等，依赖表改为 `Set` 天然去重，伪回调漏洞与槽位膨胀结构性消失。两阶段 flush + 变更门控：重求值后按 equality 比较（缺省 `Object.is`），变了才调回调；框架内部恒跑型订阅（v-for reconcile）传 `equality: null` 豁免。`batch(fn)` 原语：深度计数器挂起通知、归零按 listeners×key 去重单次通知，数组变异方法（splice/shift/unshift/sort/reverse/copyWithin/fill）在 get 陷阱自动返回 batch 包装（per-proxy 缓存、函数身份稳定），sort 比较器窗口内对其他对象的写入延迟到 batch 结束。级联防护：单帧 flush 10 轮上限，超限调度层 throw（不被单 watcher 隔离吞掉）并附 effect 链诊断，`__vhtml_dev.cascadeErrors` 可查。`document.hidden` 时 setTimeout 双通道兜底 + visibilitychange 强制 flush。
- **生命周期确定性**：公开 `disposeNode(el)` 销毁契约（谁移除 DOM 谁 dispose、幂等）；observer 降级为兜底并在真正清理时打 dev 警告（只警告 vhtml 模板衍生 DOM，三方库自管 DOM 静默回收）；`keepOnDetach` 实例字段取代 data-keep DOM 属性 hack；generation token 统一异步挂载竞态（await 边界 issue/alive 校验，嵌套异步段复用父票据）。
- **路由导航状态机（破坏性）**：导航事务化——staging（守卫+页面游离构建）→ commit（同步原子切换），新导航令牌作废在途导航，被作废导航零可见副作用（不换页/不改地址/不跑生命周期）；同目标与已激活导航 no-op 吸收（单一决策点）。staging 期写入目标参数快照，作废/阻断/redirect 回滚到最近提交快照——新页面 setup/模板首次构建即可读到目标路由参数。layout 外壳所有权上移 RouterView（活性校验 + 引用计数回收）；页缓存显式 LRU（上限 8，per-RouterView 实例，OS 多窗口互不驱逐）；`router.js` 拆分为 `router/{util,history,matcher,anchor,page,view}` 六模块 + 门面。
- **全局错误登记表**：新模块 `errors.js`（ring 100），`__vhtml_dev.errors` 为排障唯一聚合入口，编译/表达式/挂载/navigation 四类错误统一登记。

### 变更
- **set 陷阱纯替换（破坏性）**：深度合并（旧 copyBind）从写路径整体移除，迁为显式 `mergeIntoProxy` 由 v-for reconcile 位置键复用分支调用；写路径恢复字段级精确通知。数组元素整体赋值 `list[i] = {...}` 变为新身份（条目重建）而非原位合并。
- **响应式契约简化（破坏性）**：「禁 splice、slice 拷贝再赋回」废除——数组变异方法安全且保留行身份；`deep`/`deepAccess` 删除——依赖只来自求值时的真实读取，props `:x` 改引用语义；root 链穿透读补注册本地 key 通道（修复旧追踪洞）。
- **$watch 延迟队列**：删除 setup 内 $watch 的 50ms 魔法延迟——setup 期注册入队，props 绑定完成后统一排空（比 microtask 可靠）；生命周期脚本同机制，两条路径统一。
- **错误暴露规则（破坏性）**：`$emit` 使用 DOM 内置事件名从 console.warn 改为 throw；compileCode 编译失败从返回 null（静默失效）改为 throw + 登记；组件挂载失败渲染可见错误占位（pre.vhtml-error）取代静默空白；未命中任何层的裸标识符按 key 去重打拼写警告（行为不变，错误可见）。
- **unsafe 威胁模型定调**：unsafe 是「防误触层」而非安全边界（字符串字面量 `"x".constructor.constructor` 原理上可直达 Function，真隔离需 ShadowRealm/iframe）；$data/$mod/$sys 路径返回的函数统一过 safeFunction 堵住最常见的意外逃逸链，与 lockProperty 只读不可配置属性的 Proxy 不变式兼容。
- **compileCode 注释剥离**改字符串感知扫描器，不再误剥 `"http://..."` 内的 `//`（isStatement 分类正确性）。
- **导航 rejection 收口**：fire-and-forget 导航（锚点点击/redirect/守卫 next/dropPage 重建/history 监听）的页面加载失败统一登记进错误登记表，不再产生 unhandled rejection；直接 await `push()/replace()` 的调用方仍会收到 rejection。
- 导航目标校验收紧：空目标非法（曾被 `new URL('', 当前地址)` 解析成当前路径，污染无 href 锚点的 href/active）；无 href 锚点（纯 @click）不再被注册 active 同步。

### 修复
- **嵌套异步段票据作废父段**：setupRef 内部另行 issue 会作废 parseRef 在途票据，导致全部含 `<script setup>` 的组件编译中止（模板体插入但插值不渲染）；修复为子段复用父段票据，契约写入 lifecycle.js 注释。
- **disposeRuntimeSubtree 幂等契约破坏**：实例分支提前 return 跳过 DOM 子树遍历，纯元素后代 meta 残留使二次 dispose 返回 true；修复为统一「清实例树 + 清自身 + 遍历 DOM 后代」。
- **staging 后同目标导航作废在途构建**：参数快照修复使构建页自身 setup 的 URL 同步 watcher 首轮回调发起同目标导航，领票即作废在途票据——push 跳转无反应、直开 `/a/:id` 无限构建循环卡死；修复为 issue 前同目标/已激活守卫。
- **routes reload 泄漏 layout 外壳**：resetRoutes 整体丢弃缓存表前未销毁存活外壳实例（实例/watchers 泄漏）。
- **挂载失败路径 scope 未销毁**：parseRef catch 只渲染占位未 dispose，已注册 props watchers 留待 observer 兜底；现走唯一销毁口。
- **cascadeErrors 无界增长**：级联诊断 ring 上限 50。
- **锚点拦截 head 加载崩溃**：模块在 <head> 加载时 document.body 不存在，延迟到 DOMContentLoaded 绑定。

## [0.9.2] - 2026-08-27

### 新增
- **`vhtml` 命令行工具（cli/vhtml）**：单一二进制，零 Go 代码即可开发 vhtml 应用。默认命令 `vhtml`（等同 `vhtml serve`）为当前 `./ui` 目录启动 dev server：静态服务直读磁盘、SPA 回退 `root.html`（每次请求重新渲染，`{{.scoped}}` 注入）、`/vhtml/` 前缀提供框架运行时（`--src` 切换 src 模块直读用于框架调试）、文件变更 live reload（SSE + 自动注入脚本）、`vhtml.config.json` 配置 API 代理表（类 vue devServer.proxy，支持路径正则重写与 WebSocket）。原独立 `v-i18n` 工具合并为子命令 `vhtml i18n scan/add`（参数不变，提示文案同步更新）。新增 `vhtml init` 脚手架命令生成最小项目骨架。配置加载遵循 vigo/flags 原生协议：flag > 环境变量 > `vhtml.config.json` > default 标签。

### 修复
- **结构指令模板源全局共享（内存泄漏级修复）**：`v-for` 的 `sourceNodes` 与 `v-if` 链的 `sourceBranches` 从「每个实例化点各驻留一份模板克隆」改为按内容（outerHTML）全局共享一份只读模板（LRU 上限 512 项）。修复前，长列表场景中驻留规模 = item 数 × 分支数 × 模板大小（如 40 条消息的聊天页，仅游离模板源即驻留约 1.9 万 DOM 节点，超过活 DOM 本身两倍）；修复后每种模板内容全局仅一份。源节点自提取起只用于 `cloneNode` 读取，共享安全。
- **编译器 meta 不再驻留子树深克隆**：删除 `compileNode` 写入 `meta.sourceNodes/sourceAttrs` 的死代码（历史 v-if 恢复残留，全库无读取方），消除 O(节点数×深度) 的二次方驻留；组件实例的 `sourceNodes` 槽模板快照改为局部变量直传，`ComponentInstance.sourceNodes` 字段移除。
- **插槽模板全局共享**：`createSlotContents` 的投影模板与 `createOutletState` 的 fallback 模板同样接入内容寻址共享缓存（源只读），消除每个组件实例一份插槽克隆的驻留。
- **模板描述符释放解析残留**：`processScripts` 提取脚本为纯数据记录（`{code, setup, active, deactive, dispose}`）不再驻留 `<script>` 元素；`parse()` 完成后置空 `descriptor.tmp` 与 `descriptor.heads`——此前每个模板常驻一个完整 DOMParser 文档骨架（节点数统计中 47+ 个文档的来源）。
- **setupRef 闭包驻留修复**：模板属性处理提取为模块级 `applyTemplateAttrs`，避免 `bodyClone`/`attrs` 被 setupRef 作用域内长寿命的 watch 闭包共享 context 提升而终生驻留（V8 闭包共享上下文语义）。

### 变更
- **RouterView 默认缓存 key**：默认 `cacheKey` 由 `fullPath`（含 query）改为纯 `path`，query 变化只更新路由状态（`updateRouter`）而不再重挂页面 DOM；`cacheKey: false` / string / function 语义不变。

## [0.9.0] - 2026-06-15

### 新增
- **vbus 跨模块事件广播**：新增 `$mod.$bus` 事件总线，支持模块间松散耦合通信，`$bus.emit()` / `$bus.on()` / `$bus.off()` API。
- **虚拟路由**：RouterView 重构为基于 history 栈的路由管理，统一路径解析逻辑，支持浏览器前进/后退与编程式导航的无缝衔接。
- **RouterView 调试日志**：通过 `localStorage.debug` 控制路由调试日志输出，包含路由前缀、routes 加载、跳转匹配、history 回放和页面组件加载路径。
- **$emit 内置事件名警告**：当组件 `$emit` 使用内置 DOM 事件名（如 `click`、`submit` 等）时输出控制台警告，防止与原生事件冲突。

### 变更
- **ES-only 构建输出**：构建产物切换为 ES module only，`package.json` entry 指向 `dist/vhtml.min.js`，移除 CommonJS 兼容。
- **VHTML 初始化 API 重写**：`Vhtml` 类重构初始化流程和响应式集成，`mount()` / `destroy()` 生命周期更清晰。
- **编译器资源 URL 解析重写**：静态资源 URL 统一按组件相对路径解析，`src`、`srcset`、`href` 等属性处理一致。
- **v-for key 解析改进**：优化列表渲染的 key 解析和 DOM 协调逻辑，减少不必要的 DOM 操作。
- **核心模块拆分**：compiler 和 component 从 core 中拆分为独立模块，职责更清晰。

### 修复
- **sandbox window 属性安全访问**：sandbox 模式下安全访问 `window` 属性并正确绑定方法，防止非法访问。
- **RouterView 缓存 key**：缓存 key 排除 hash fragment，避免 hash 变化导致不必要的视图重建。
- **页面 content instance**：修复页面渲染中 content instance 未正确附加到 layout 的问题。

## [0.8.3] - 2026-06-06

### 新增
- **unsafe 沙盒模式**：组件标记 `unsafe` 属性进入受限沙盒，传染所有子孙组件。restricted 下 `fetch` 仅限 scoped 内请求，禁止 `document`/`window`/`history`，不加载外部脚本，禁止 `import`。
- **`$mod.restrictedFetch`**：模块初始化时定义受限 fetch，unsafe 模式下自动使用。
- **组件别名（alias）机制**：`addAlias(prefix, baseUrl)` 将 HTML 标签前缀映射到 URL 路径，支持全局和 scoped 别名，`resolveComponentUrl` 自动解析。
- **`_scriptError` 错误标记**：`ComponentInstance` 新增 `_scriptError` 字段，生命周期脚本执行失败时记录错误信息，调用方可检查脚本是否成功。

### 变更
- **变量池优先级重构**：`$data → $mod → $sys → expose → execArgs → window`。
- **sandbox 双模式重构**：三级 expose（native/framework/global），unsafe bool 控制，统一编译缓存，去除模式字符串。
- **`$mod` 精简**：删除 `$axios`、`baseURL`、`origin`，保留 `scoped`、`$bus`、`$i18n`、`$t`、`fetch`、`restrictedFetch`。
- **删除 `$ctx`**：移除 `createCtxContext`、DOM `$ctx` getter、sandbox 中 `$ctx` 链。`createRuntimeContext` 仅返回 `{ $sys, $mod }`。
- **Object.defineProperty 写保护**：`$mod` 框架 key 通过 `writable: false` 锁定，替代 Proxy 封装层。
- **删除 `!` 前缀**：属性编译中移除已废弃的 `!` 前缀判断。
- **`router_prefix` 空字符串语义统一**：RouterView 路由前缀统一使用 `router_prefix`，静态资源不读取路由前缀。
- **静态资源 scoped 解析统一**：资源 URL 预处理和动态绑定统一按 `$mod.scoped` 加前缀，保留 `@`、`http(s)` 和 `//` 逃逸规则。
- **RouterView 绝对路径坐标系**：routes 表、`$router` 和 `<a>` 统一标准化为可见绝对路径后再匹配；`@/path` 跳过路由路径标准化，`http(s)` 链接保持原样。
- **RouterView 调试日志**：通过浏览器端 `localStorage.debug` 输出路由前缀、routes 加载、跳转匹配、history 回放和页面组件加载路径。
- **RouterView routes schema 前缀**：routes 模块支持 `path_prefix` / `component_prefix`；`path_prefix` 默认 vrouter 所在 `$mod.scoped`，`vrouter[prefix]` / `:prefix` 只写入 `$router.router_prefix` 并覆盖导航前缀。
- **`vrouter[:params]` 固定参数**：RouterView 支持注入固定 `$router.params`，页面、路由守卫 `to.params` 和 `component(path, params)` 动态组件路径函数同步可见，动态路由参数同名时覆盖固定参数。
- **RouterView 纯 path 导航**：移除 `{ name }` 导航和 routes 的 `name` / `description` 字段处理，路由匹配统一基于 path。
- **404 占位组件视觉增强**：从 1em 红色圆点改为可见错误块，日志级别从 warn 提升到 error。
- **`addAlias` 参数校验**：`baseUrl` 必须以 `/` 或 `https://` 开头，防止路径拼接错误。

### 修复
- **页面实例树泄漏**：`Page.deactive` 不再仅运行生命周期，同时将页面内容实例从父实例树断开（保留子树），防止 `runRuntimeTreeLifecycle` 遍历到旧页面实例导致多次激活。
- **`ModuleContextManager.clear()` alias 残留**：`clear()` 现在同时清空 `_aliasMap` 和 `_globalAliases`，防止重载模块时旧 alias 冲突。
- **`loadEnvConfig` base URL 防御**：增加 `mod.scoped &&` 空值保护，防止构建非法 URL。
- **`_scriptError` 追踪**：生命周期脚本失败时在实例上设置错误标记，替代静默吞异常。

### 移除
- `getModuleContext`、`getBaseURL`、`scopedBaseURL` — 未使用的导出函数。
- `ForceUpdate`、`clearNodeState`、`inferScopedFromUrl`、`scopedMarkerSegments` — 死代码。
- `hasProtocol`、`isHttpProtocol`、`isProxy` — 降为非导出内部函数。
- `patchModule` 方法 — 一行转发，调用方直接使用 `mergeModulePatch`。
- `moduleReservedKeys` — `lockProperty` 已覆盖保护需求。

## [0.8.2] - 2026-06-02

### 新增
- **i18n scan --autoremove**：`v-i18n scan` 新增 `--autoremove` 标志，默认关闭；开启后自动清理无用、空值和缺失的翻译键，未开启时显示警告及截断的键名列表。

### 变更
- **拆分资源 URL 与路由 href**：静态资源按 `$mod.scoped` 解析，`<a>` 跳转按所属 RouterView 的 `router_prefix` 解析。
- **srcset 属性支持**：新增 `resolveSrcset()` 处理 `<img srcset>` 属性的 URL 解析。
- **router prefix 集中化**：RouterView 统一处理路由前缀，组件通过 `$sys` 继承所属 `$router`。

### 修复
- **router push/replace 同步匹配**：`push()` 和 `replace()` 方法在导航前同步匹配路由，确保路径在导航前已正确解析。
- **RouterView 重复挂载**：`getOrCreateView` 仅挂载新创建的视图，不再每次访问都重新挂载。
- **router modulePath 回退**：当 `router_prefix` 不存在时回退到 `scoped` 路径。
- **i18n 响应式代理**：i18n 消息使用 reactive proxy 包装，支持变更检测。
- **异步操作空值安全**：`parseRef()` 和 `setupRef()` 在异步操作后增加空值检查，防止已销毁组件崩溃。
- **CLI app 初始化简化**：移除 `vigo.New()` 中未使用的 init 函数参数。

## [0.8.1] - 2026-05-21

### 新增
- **`<template>` 元素支持**：`<template>` 支持 `v-if`/`v-else-if`/`v-else` 和 `v-for` 指令，实现多根节点的条件渲染和列表渲染，DOM 中不留任何包装元素痕迹。
- **v-for 内 v-if 链支持**：`<template v-for>` 内的兄弟 `v-if`/`v-else` 节点正确编组为条件链。

### 变更
- **v-if/v-for 编译器重构**：条件链和列表渲染改用 `<!--~vif-->`/`<!--~vfor-->`/`<!--~vitem-->` 注释标记锚点替代 `<div>` 占位符，重排序和清理逻辑基于标记范围操作。
- **slot 空白节点过滤**：组件插槽解析时跳过纯空白文本节点，`<x></x>` 和 `<x>\n</x>` 行为一致。

### 修复
- **template 内容 vrefof 缺失**：`syncRefOwnerId` 遍历 DOM 时深入 `<template>.content` 片段，确保 scoped 样式和 slot 解析正确作用于 template 内部元素。
- **v-else/v-else-if 属性残留**：条件链编译时清除所有指令属性。

## [0.8.0] - 2026-05-21

### 新增
- **Vhtml 类框架入口**：`index.js` 新增 `Vhtml` 类管理框架生命周期，暴露 `mount()`、`destroy()`、`parseDom()`、`parseRef()` 公开方法，`window.$vhtml` 为全局单例实例。
- **路由 error_redirect**：路由配置新增 `error_redirect`，页面加载失败时自动跳转备用路由。
- **路由 component 函数参数**：`component` 函数第二个参数传入 `matchedRoute.params`。
- **scoped 模块 fetch 方法**：`$mod.fetch()` 自动处理 scoped URL 解析。
- **IMG scoped URL**：`<img>` 标签的 `src` 属性自动解析 scoped 路径。
- **链接 target="_blank"**：导航处理器支持 `target="_blank"`，自动 `window.open`。

### 变更
- **核心模块扁平化**：移除旧 `runtime/` 目录，核心模块（compiler、component、reactive、sandbox、router、loader）扁平化到 `src/`。
- **渲染器重构**：`renderer.js` 从全局副作用的 bootstrap 重构为纯 `createRenderContext` 工厂，MO/vdelay/样式交由 Vhtml 实例管理。
- **合并 component 模块**：组件系统（component.js + slots.js + scope.js + instance.js + store.js）合并为单一文件。
- **合并 compiler 模块**：编译器（attributes.js + structure.js）合并为单一文件。
- **统一 data-keep**：`data-vrouter-cache` 和 `data-vrouter-layout` 合并为 `data-keep` 属性。
- **i18n 消息隔离**：使用 bucket key 防止不同模块间消息键名冲突。
- **v-i18n 输出路径**：非默认入口时自动调整输出路径，修复扫描统计计数。

### 优化
- **沙盒代理原型链**：属性查找从 11 步链式 `if/in` 改为原型链查找，利用 V8 内联缓存加速表达式执行。

### 修复
- **MO 挂起机制**：组件解析时挂起 MutationObserver，防止重入突变导致渲染异常。
- **X-No-Fallback 请求头**：fetch 请求新增 `X-No-Fallback` 头，阻止服务端降级转发。
- **布局样式**：`vrouter` 新增 `height: 100%`、`overflow: auto`，修复布局滚动问题。
- **多行表达式**：`vproxy` 支持多行表达式编译，带 `return` 语句兜底。
- **移除 eval**：沙盒暴露全局中移除 `eval`，提升安全性。

### 移除
- 移除 `window.__VhtmlCtx__` 全局泄漏。
- 移除 `renderer.js` 中的 `bootstrapVhtml` 和 `createVhtmlApp`。
- 移除 `docs/usage.md` 过期文档。

## [0.7.4] - 2026-04-15

### 变更
- 重构 `v-i18n` CLI：精简为仅保留 `scan` 和 `add` 两个命令，支持固定顺序的 JSON 输出。
- 升级 `vigo` 依赖从 `v0.6.0` 到 `v0.6.5`，修复 `flags` API 兼容性问题。

### 修复
- 修复 `v-i18n scan` 输出指令，改为可直接复制执行的 `v-i18n add -json` 格式。

## [0.7.3] - 2026-04-15

### 变更
- 将 `v-i18n` CLI 版本号与根目录 `package.json` 统一，移除独立版本管理。
- 更新 `docs/agents.md` 中 `v-i18n` 的使用示例和安装说明。

## [0.7.2] - 2026-04-15

### 变更
- 重构运行时模块上下文和路由初始化逻辑。
- 规范化路由模块的默认导出处理。

## [0.7.1] - 2026-04-15

### 新增
- 路由系统新增尾部斜杠重定向，并防止重复导航。

### 变更
- 重构运行时变量池架构，采用四层模型。
- 重构 `v-for` 渲染逻辑，引入基于记录的缓存机制。
- 更新运行时变量池模型的相关文档。

### 修复
- 修复列表在空状态切换后的渲染恢复问题。
- 改进 `v-for` 正则表达式以兼容更多语法模式。

## [0.7.0] - 2026-03-14

### 变更
- 重构核心运行时架构（`refactor(core): Rebuild runtime architecture`）。

## [0.6.1] - 2026-03-11

### 新增
- 路由系统新增 `cacheKey` 支持，实现页面缓存和实例共享。
- 路由系统新增重定向支持，并分离字符串匹配与正则匹配逻辑。

### 变更
- 重写 `vget.js`，采用基于类的架构，并优化 `vproxy` 性能。
- 优化 `vproxy` 更新调度策略，增加代码缓存机制。
- 为 `vmessage` 的 CSS 类名添加 `vmsg-` 前缀，避免样式冲突。
- 更新项目依赖，并在 `vproxy` 中新增 `$watch` 辅助方法。

### 修复
- 修复 `cacheKey` 未被正确保存的问题。
- 路由系统新增可选参数支持。
- 修复 vhtml 文档中双向绑定 prop 的语法示例。

---

## 发布流程

本项目同时作为 **npm 包**（`@veypi/vhtml`）和 **Go module**（`github.com/veypi/vhtml`）发布。发版核心围绕 `src/` 源码和 `package.json`，`vhtml` CLI（`cli/vhtml`）作为辅助工具同步更新。

发布新版本时，请按以下步骤操作：

### 1. 更新版本号
- 更新 `package.json` 中的 `version` 字段。
- 同步更新 `cli/vhtml/main.go` 中的 `version` 变量（保持与 `package.json` 一致）。

### 2. 更新文档
- 如果 CLI 命令行为或用法有变化，更新 `cli/vhtml/README.md`。
- 如果 CLI 使用示例需要更新，同步修改 `SKILL.md`（仓库根，即原 docs/agents.md 迁移后的核心技能文件）。
- 在 `docs/CHANGELOG.md` 顶部新增一个版本章节，描述本次 `src/` 核心变更和发布内容。

### 3. 构建并更新 dist
```bash
npm run build
```
- 确保 `dist/` 目录下的产物已更新。
- 将 `dist/` 变更一并提交。

### 4. 本地测试
```bash
# 测试 vhtml 构建产物
npm run build

# 测试 vhtml CLI
go build -o vhtml ./cli/vhtml
go install github.com/veypi/vhtml/cli/vhtml
vhtml -h
```

### 5. 在 `dev` 分支提交变更
```bash
git checkout dev
git add package.json dist/ docs/CHANGELOG.md [其他变更文件]
git commit -m "chore(release): bump version to vX.Y.Z"
```

### 6. 将 `dev` 合并到 `main`
```bash
git checkout main
git merge dev
git push origin main dev
```

### 7. 创建并推送标签
```bash
git tag vX.Y.Z
git push origin vX.Y.Z
```

### 8. 发布到 npm
```bash
npm publish --access public
```

### 9. 验证远程安装（Go）
```bash
go clean -modcache
GOPROXY=https://goproxy.cn,direct GOSUMDB=off \
  go install github.com/veypi/vhtml/cli/vhtml@vX.Y.Z
vhtml -h
```

### 10. 切回 `dev` 分支
```bash
git checkout dev
```

### 注意事项
- Go module proxy 会永久缓存版本。如果某个标签有问题，**不要 force-push 同一个标签**。必须递增版本号重新打标签（例如 `v0.7.3` → `v0.7.4`）。
- `vhtml` CLI 的版本号必须始终与 `package.json` 保持同步。
- `cli/vhtml` 依赖 vigo 的新 API（contrib/proxy、flags JSON 配置）时，发版前必须确保 vigo 已打上包含对应改动的标签，并将 `go.mod` 的 vigo 版本提升到该标签，否则脱离 go.work 构建（go install）会失败。
- 每次发版必须确保 `dist/` 是最新构建的，因为 npm 发布以 `dist/` 为主要内容。
