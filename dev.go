//
// dev.go
// Copyright (C) 2026 veypi <i@veypi.com>
//
// Distributed under terms of the MIT license.
//

package vhtml

import (
	"embed"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strconv"

	"github.com/veypi/vigo"
	"github.com/veypi/vigo/static"
	"github.com/veypi/vigo/utils"
)

// FrameworkRouter 返回 vhtml 运行时与官方组件资源路由，供 CLI 挂载到 /v：
//
//	vhtml.min.js   框架入口。srcMode=false → 内嵌 dist 打包版；srcMode=true → src/index.js（模块直读调试）
//	/{path:*}      dist 分块、src 模块、ui 官方组件与内置介绍页
//
// srcMode 下优先读本地 src/dist/ui，目录不存在时回落内嵌资源。
func FrameworkRouter(srcMode bool) vigo.Router {
	r := vigo.NewRouter()
	entryHandler := MinJSHandler(srcMode)
	r.Get("vhtml.min.js", entryHandler)
	r.Head("vhtml.min.js", entryHandler)
	current := utils.CurrentDir(0)
	if !srcMode {
		current = ""
	}
	fsys := static.NewMultiFS(frameworkFS(srcMode, current), resourceFS(uifs, "ui", current))
	opts := []static.Option{
		static.WithCacheControl("no-cache"),
		static.WithSPA("root.html", nil, func() map[string]any {
			return map[string]any{"scoped": r.String()}
		}),
	}
	assetHandler := vigo.MountHandler(r, static.NewHandler(fsys, opts...))
	serve := func(x *vigo.X) {
		x.Header().Set("vhtml-scoped", r.String())
		assetHandler(x)
	}
	r.Get("/{path:*}", serve)
	r.Head("/{path:*}", serve)
	return r
}

func resourceFS(embedded embed.FS, dir, current string) fs.FS {
	if current != "" {
		local := path.Join(current, dir)
		if st, err := os.Stat(local); err == nil && st.IsDir() {
			return os.DirFS(local)
		}
	}
	fsys, err := fs.Sub(embedded, dir)
	if err != nil {
		panic(err)
	}
	return fsys
}

func frameworkFS(srcMode bool, current string) fs.FS {
	if !srcMode {
		return resourceFS(distfs, "dist", "")
	}
	// Built vendor entries must precede the npm-facing source wrappers. Keep
	// framework modules live from src, while browsers only see relative imports.
	return static.NewMultiFS(resourceFS(distfs, "dist", current), resourceFS(srcfs, "src", current))
}

// MinJSHandler 输出框架入口 JS（srcMode 语义同 FrameworkRouter）。
func MinJSHandler(srcMode bool) func(*vigo.X) {
	fsys := frameworkFS(srcMode, utils.CurrentDir(0))
	entry := "vhtml.min.js"
	if srcMode {
		entry = "index.js"
	}
	return func(x *vigo.X) {
		x.Header().Set("cache-control", "no-cache")
		data, err := fs.ReadFile(fsys, entry)
		if err != nil {
			x.WriteHeader(404)
			return
		}
		x.Header().Set("content-type", "text/javascript; charset=utf-8")
		x.Header().Set("content-length", strconv.Itoa(len(data)))
		if x.Request.Method == http.MethodHead {
			x.WriteHeader(http.StatusOK)
			return
		}
		_, _ = x.Write(data)
	}
}
