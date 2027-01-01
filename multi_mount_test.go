package vhtml

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/veypi/vigo"
)

// 与 aic 拓扑一致：同一个全局 vhtml.Router 同时挂在根 /v 与嵌套 /vb/v。
// 验证入口精确路由与 catch-all 静态资源在任意挂载深度都一致可用。
func TestRouterMultiMountEntryAndAssets(t *testing.T) {
	root := vigo.NewRouter()
	vb := vigo.NewRouter()
	vb.Extend("v", Router)
	root.Extend("vb", vb)
	root.Extend("v", Router)

	get := func(target string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, target, nil)
		w := httptest.NewRecorder()
		root.ServeHTTP(w, req)
		return w
	}

	debugMode := os.Getenv("debug") != ""
	for _, prefix := range []string{"/v", "/vb/v"} {
		entry := get(prefix + "/vhtml.min.js")
		if entry.Code != http.StatusOK {
			t.Fatalf("GET %s/vhtml.min.js = %d, body %q", prefix, entry.Code, entry.Body.String())
		}
		// 多挂载是刻意设计：用户侧 /v 与 /vb/v 都能访问资源；包自身 scoped 仍只取最后挂载的 /v。
		if got := entry.Header().Get("vhtml-scoped"); got != "/v" {
			t.Fatalf("GET %s/vhtml.min.js vhtml-scoped = %q, want %q", prefix, got, "/v")
		}
		css := get(prefix + "/global.css")
		if css.Code != http.StatusOK {
			t.Fatalf("GET %s/global.css = %d", prefix, css.Code)
		}
		if debugMode {
			continue
		}
		manifestRes := get(prefix + "/manifest.json")
		if manifestRes.Code != http.StatusOK {
			t.Fatalf("GET %s/manifest.json = %d", prefix, manifestRes.Code)
		}
		var manifest moduleManifest
		if err := json.Unmarshal(manifestRes.Body.Bytes(), &manifest); err != nil {
			t.Fatal(err)
		}
		hash := manifest.Hashes["vhtml.min.js"]
		if hash == "" || hash != frameworkVersion {
			t.Fatalf("GET %s manifest hash = %q, want frameworkVersion %q", prefix, hash, frameworkVersion)
		}
		if entry.Body.String() != get("/v/vhtml.min.js").Body.String() {
			t.Fatalf("GET %s/vhtml.min.js body differs from /v entry", prefix)
		}
		versioned := get(prefix + "/vhtml.min.js?__v=" + hash)
		if versioned.Code != http.StatusOK || versioned.Header().Get("Cache-Control") != cacheImmutable {
			t.Fatalf("%s versioned entry: code=%d cc=%q, want 200 %q", prefix, versioned.Code, versioned.Header().Get("Cache-Control"), cacheImmutable)
		}
		if versioned.Body.String() != entry.Body.String() {
			t.Fatalf("%s versioned entry body differs from unversioned body", prefix)
		}
	}
}
