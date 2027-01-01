//
// init.go
// Copyright (C) 2026 veypi <i@veypi.com>
//
// Distributed under terms of the MIT license.
//

package vhtml

import (
	"crypto/sha1"
	"embed"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path"
	"regexp"
	"strings"

	"github.com/veypi/vigo"
	"github.com/veypi/vigo/static"
	"github.com/veypi/vigo/utils"
)

var Router = vigo.NewRouter()

// embedETags 预计算 FS 的内容哈希 etag 表（fs 路径 → quoted etag）。
// go:embed 文件 mtime 恒为零 → size+mtime 形态的 etag 退化为尺寸函数，
// 同尺寸改动 304 假命中、发旧缓存内容（生产构建升级后浏览器不更新）。
// 启动时对 FS 全量哈希一次（文件在内存，成本可忽略），静态文件全部内容寻址。
func embedETags(fsys fs.FS) map[string]string {
	out := make(map[string]string)
	_ = fs.WalkDir(fsys, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		data, err := fs.ReadFile(fsys, p)
		if err != nil {
			return nil
		}
		out[p] = fmt.Sprintf(`"%x"`, sha1.Sum(data))
		return nil
	})
	return out
}

// manifestHashes 从 embed ETag 表派生逐文件内容哈希（sha1 前 12 位 hex），
// 键为模块相对路径（不带前导 /）。排除 manifest.json 与 root.html：manifest
// 自身始终 no-cache 回源/重验证，壳响应走独立 SPA no-cache。
func manifestHashes(etags map[string]string) map[string]string {
	out := make(map[string]string, len(etags))
	for name, etag := range etags {
		if name == "manifest.json" || name == "root.html" {
			continue
		}
		sum := strings.Trim(etag, `"`)
		if len(sum) < 12 {
			continue
		}
		out[name] = sum[:12]
	}
	return out
}

const (
	cacheImmutable  = "public, max-age=31536000, immutable"
	cacheRevalidate = "no-cache"
)

var contentHashName = regexp.MustCompile(`-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$`)

// contentHashedPath identifies build-generated names whose path already owns a
// content identity, for example index-D3x7bijn.js. Query parameters add no
// safety when a CDN ignores them, so only these paths may use immutable.
func contentHashedPath(urlPath string) bool {
	return contentHashName.MatchString(path.Base(urlPath))
}

// moduleCacheControl 只对两类 URL 给 immutable：文件名自带内容哈希的构建产物
// （index-XXXXXXXX.js 等），以及 __v 恰好一个且等于该文件在 hashes 表中的内容
// 哈希的请求（源站按 path 取当前文件，内容变 hash 必变，旧键不会命中新内容）。
// 其余一律 no-cache + ETag 重验证（304 同样携带 Cache-Control 与 ETag）；SPA
// 壳响应与 debug 磁盘直读另有 no-cache / no-store 覆盖。
func moduleCacheControl(hashes map[string]string) static.Option {
	return static.WithCacheControlFunc(func(r *http.Request) string {
		if contentHashedPath(r.URL.Path) {
			return cacheImmutable
		}
		if values := r.URL.Query()["__v"]; len(values) == 1 && hashes != nil {
			name := strings.TrimPrefix(r.URL.Path, "/")
			if want := hashes[name]; want != "" && values[0] == want {
				return cacheImmutable
			}
		}
		return cacheRevalidate
	})
}

// frameworkVersion 是框架入口 vhtml.min.js 自身的文件内容哈希，即 /v 挂载点
// hashes["vhtml.min.js"]。壳模板用它给入口 import 拼 ?__v=，让无后缀 SPA 壳
// （ESA 兜底 bypass_all 每次回源）发出的入口 URL 随该文件内容自动换键并命中
// immutable；debug/srcMode 为空（磁盘直读 no-store，入口保持裸 URL）。
var frameworkVersion string

func shellAttrs(scoped string) map[string]any {
	return map[string]any{"scoped": scoped, "frameworkVersion": frameworkVersion}
}

//go:embed ui/*
var uifs embed.FS

//go:embed src/*
var srcfs embed.FS

//go:embed dist/*
var distfs embed.FS

// 为引用该库的提供vhtml.js静态服务
// 使用方法:
// 1. 后端扩充路由 Router.Extend("v", vhtml.Router)
// 2. 前端引用: <script type="module" key="vhtml" src="/v/vhtml.min.js"></script>
func init() {
	current := utils.CurrentDir(0)
	debug := os.Getenv("debug")
	srcMode := debug != "" && current != ""
	entryHandler := MinJSHandler(srcMode)
	if !srcMode {
		current = ""
	}
	var lfs fs.FS = static.NewMultiFS(frameworkFS(srcMode, current), resourceFS(srcfs, "src", current), resourceFS(uifs, "ui", current))
	opts := []static.Option{static.WithSPA("root.html", nil, func() map[string]any { return shellAttrs(Router.String()) })}
	// srcMode 磁盘直读、实时编辑：不发版本号（前端按无版本处理），且一律
	// no-store——debug 的意义就是改完刷新即见；handler 默认的 max-age=600 会让
	// JS/JSON 吃十分钟旧缓存（模板靠 loader 的 no-cache 幸免）。embed 构建才内容
	// 寻址。
	var hashes map[string]string
	if !srcMode {
		etags := embedETags(lfs)
		hashes = manifestHashes(etags)
		frameworkVersion = hashes["vhtml.min.js"]
		lfs = withModuleManifest(lfs, etags, hashes)
		opts = append(opts, static.WithETagCache(etags), moduleCacheControl(hashes), static.WithSPACacheControl(cacheRevalidate))
	} else {
		opts = append(opts, static.WithCacheControl("no-store"))
	}
	renderEnv := func(x *vigo.X) {
		x.Header().Set("vhtml-scoped", Router.String())
		x.Header().Set("vhtml-debug", debug)
	}
	staticHandler := static.NewHandler(lfs, opts...)
	assetHandler := vigo.MountHandler(Router, staticHandler)
	if srcMode {
		// srcMode 下 vhtml.min.js 映射到 src/index.js（由 MinJSHandler 处理）。
		Router.Get("vhtml.min.js", renderEnv, entryHandler)
		Router.Head("vhtml.min.js", renderEnv, entryHandler)
	} else {
		// 精确路由 vhtml.min.js 不是 :path catch-all，不能交给 MountHandler 按静态
		// router.String() 做 StripPrefix：同一 Router 可同时挂载在 /v 与嵌套 /vb/v，
		// 静态挂载前缀只能代表其中一处。这里固定以根相对名交给底层 staticHandler，
		// 完整保留 ETag / __v 内容哈希缓存 / 304 语义且与挂载深度无关。
		entryAssetHandler := func(x *vigo.X) {
			req := *x.Request
			u := *x.Request.URL
			u.Path = "/vhtml.min.js"
			req.URL = &u
			staticHandler.ServeHTTP(x, &req)
		}
		Router.Get("vhtml.min.js", renderEnv, entryAssetHandler)
		Router.Head("vhtml.min.js", renderEnv, entryAssetHandler)
	}
	Router.Get("/{path:*}", renderEnv, assetHandler)
	Router.Head("/{path:*}", renderEnv, assetHandler)
}

// SPAHandler 构建 SPA 壳 handler（root.html 模板 + scoped 注入 + env 响应头 +
// embed 内容哈希 etag）。两个用途：WrapUI 的 /{path:*} fallback；UI 属主包直接
// 取得后注入动态文件路由做文档导航回落（如 aic/skills 包文件：页面 URL 与文件
// URL 同址，直达/刷新时发壳，组件 loader 带 X-No-Fallback 重取走原样分支）。
//
// 调用约定同 WrapUI：须由 UI 属主包直接调用（debug 模式按调用方目录磁盘直读
// ui/，CurrentDir(1) 取的是本函数的调用方）。
func SPAHandler(router vigo.Router, uiFS embed.FS, args ...string) func(*vigo.X) {
	return spaHandler(router, uiFS, utils.CurrentDir(1), args...)
}

// SpaConfig 导出 SPA 壳的 static.WithSPA 三元配置（壳文件名、壳内容、scoped 注入
// resolver），供需要"文件优先 + 目录/缺失对浏览器导航成壳"协商语义的静态 handler
// 直接挂载（如 aic /fs/cloud 文件服务：文件直出不变；目录/缺失的导航回落壳，raw
// 仍 JSON/404）。SPAHandler 是其成品 handler 封装（含 env 响应头）。content 非 nil
// 时 handler 不读自身 FS——/fs/cloud 的 FS 是用户文件，里面没有 root.html。
//
// 调用约定同 SPAHandler：须由 UI 属主包直接调用（debug 模式按调用方目录磁盘直读
// ui/，CurrentDir(1) 取的是本函数的调用方）。壳内容在配置构建时一次性读入（与
// UFS handler 首次请求 resolveSpa 等价）；debug 下改 root.html 需重启才反映到
// 该挂载点（WrapUI 本体走 handler FS 直读，不受影响）。
func SpaConfig(router vigo.Router, uiFS embed.FS) (string, []byte, func() map[string]any) {
	attrsFn := func() map[string]any { return shellAttrs(router.String()) }
	debug := os.Getenv("debug")
	current := utils.CurrentDir(1)
	if debug != "" && current != "" {
		if b, err := os.ReadFile(path.Join(current, "ui", "root.html")); err == nil {
			return "root.html", b, attrsFn
		}
	}
	if b, err := fs.ReadFile(uiFS, "ui/root.html"); err == nil {
		return "root.html", b, attrsFn
	}
	// 保守回落：content=nil 交还 handler 从自身 FS 读（找不到则 warn 关闭 SPA）。
	return "root.html", nil, attrsFn
}

func WrapUI(router vigo.Router, uiFS embed.FS, args ...string) vigo.Router {
	handler := spaHandler(router, uiFS, utils.CurrentDir(1), args...)
	router.Get("/{path:*}", handler)
	router.Head("/{path:*}", handler)
	return router
}

func spaHandler(router vigo.Router, uiFS embed.FS, current string, args ...string) func(*vigo.X) {
	debug := os.Getenv("debug")
	var lfs fs.FS
	var err error
	var fileHandler http.Handler
	// debug 磁盘直读不发逐文件 hash；embed 构建下发 manifest.json hashes。
	if debug != "" && current != "" {
		// debug：磁盘直读（os.DirFS），mtime 真实，默认 etag（size+mtime）即可——
		// 且文件实时编辑，内容哈希表反而会冻住 etag。no-store：改完刷新即见
		// （handler 默认 max-age=600，会让 JS/JSON 吃十分钟旧缓存）。
		lfs = os.DirFS(path.Join(current, "ui"))
		fileHandler = static.NewHandler(lfs, static.WithSPA("root.html", nil, func() map[string]any {
			return shellAttrs(router.String())
		}), static.WithCacheControl("no-store"))
	} else {
		lfs, err = fs.Sub(uiFS, "ui")
		if err != nil {
			panic(err)
		}
		// embed：mtime 恒为零 → 内容哈希 etag（embedETags 注释见函数头）。
		etags := embedETags(lfs)
		hashes := manifestHashes(etags)
		lfs = withModuleManifest(lfs, etags, hashes)
		fileHandler = static.NewHandler(lfs, static.WithSPA("root.html", nil, func() map[string]any {
			return shellAttrs(router.String())
		}), static.WithETagCache(etags), moduleCacheControl(hashes), static.WithSPACacheControl(cacheRevalidate))
	}
	renderEnv := func(x *vigo.X) {
		x.Header().Set("vhtml-scoped", router.String())
		x.Header().Set("vhtml-debug", debug)
		for i := 0; i < len(args); i += 2 {
			x.Header().Set("vhtml-"+args[i], args[i+1])
		}
	}
	// 路由链上的多个 handler 本就是顺序调用，包成单闭包等价（renderEnv 写响应头，
	// fileHandler 写体）。静态 handler 看到的是相对 router 挂载点的路径。
	serve := vigo.MountHandler(router, fileHandler)
	return func(x *vigo.X) {
		renderEnv(x)
		serve(x)
	}
}
