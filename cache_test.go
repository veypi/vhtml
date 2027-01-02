package vhtml

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"

	"github.com/veypi/vigo/static"
)

func TestModuleCacheControl(t *testing.T) {
	fsys := fstest.MapFS{
		"app.js":            &fstest.MapFile{Data: []byte("export default 1")},
		"index-D3x7bijn.js": &fstest.MapFile{Data: []byte("export default 2")},
		"manifest.json":     &fstest.MapFile{Data: []byte(`{"schema":1}`)},
		"root.html":         &fstest.MapFile{Data: []byte("<html>shell</html>")},
		"docs/guide.txt":    &fstest.MapFile{Data: []byte("guide")},
	}
	hashes := manifestHashes(embedETags(fsys))
	appHash := hashes["app.js"]
	if appHash == "" {
		t.Fatal("hashes missing app.js")
	}
	if _, ok := hashes["manifest.json"]; ok {
		t.Fatal("hashes must exclude manifest.json")
	}
	if _, ok := hashes["root.html"]; ok {
		t.Fatal("hashes must exclude root.html")
	}
	h := static.NewHandler(fsys, static.WithSPA("root.html", nil, nil), static.WithSPACacheControl(cacheRevalidate), moduleCacheControl(hashes))

	cases := []struct {
		name   string
		target string
		accept string
		want   string
	}{
		{name: "matching file hash is immutable", target: "/app.js?__v=" + appHash, want: cacheImmutable},
		{name: "stale hash revalidates", target: "/app.js?__v=000000000000", want: cacheRevalidate},
		{name: "missing version revalidates", target: "/app.js", want: cacheRevalidate},
		{name: "bootstrap nonce revalidates", target: "/app.js?__v=nonce", want: cacheRevalidate},
		{name: "repeated __v revalidates even when one matches", target: "/app.js?__v=" + appHash + "&__v=" + appHash, want: cacheRevalidate},
		{name: "manifest never immutable even with __v", target: "/manifest.json?__v=" + appHash, want: cacheRevalidate},
		{name: "raw shell never immutable even with __v", target: "/root.html?__v=" + appHash, want: cacheRevalidate},
		{name: "SPA navigation always revalidates", target: "/route?__v=" + appHash, accept: browserAcceptForTest, want: cacheRevalidate},
		{name: "raw root shell always revalidates", target: "/?__v=" + appHash, want: cacheRevalidate},
		{name: "raw directory shell always revalidates", target: "/docs?__v=" + appHash, want: cacheRevalidate},
		{name: "hashed path with matching hash", target: "/index-D3x7bijn.js?__v=" + hashes["index-D3x7bijn.js"], want: cacheImmutable},
		{name: "hashed path without version", target: "/index-D3x7bijn.js", want: cacheImmutable},
		{name: "hashed path ignores stale query", target: "/index-D3x7bijn.js?__v=old", want: cacheImmutable},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, tc.target, nil)
			if tc.accept != "" {
				r.Header.Set("Accept", tc.accept)
			}
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			if w.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", w.Code)
			}
			if got := w.Header().Get("Cache-Control"); got != tc.want {
				t.Errorf("Cache-Control = %q, want %q", got, tc.want)
			}
			if tc.want == cacheImmutable {
				etag := w.Header().Get("ETag")
				if etag == "" {
					t.Fatal("immutable response missing ETag")
				}
				r304 := httptest.NewRequest(http.MethodGet, tc.target, nil)
				r304.Header.Set("If-None-Match", etag)
				if tc.accept != "" {
					r304.Header.Set("Accept", tc.accept)
				}
				w304 := httptest.NewRecorder()
				h.ServeHTTP(w304, r304)
				if w304.Code != http.StatusNotModified || w304.Body.Len() != 0 {
					t.Fatalf("conditional status = %d body=%d, want 304/empty", w304.Code, w304.Body.Len())
				}
				if got := w304.Header().Get("Cache-Control"); got != tc.want {
					t.Errorf("304 Cache-Control = %q, want %q", got, tc.want)
				}
				if got := w304.Header().Get("ETag"); got != etag {
					t.Errorf("304 ETag = %q, want %q", got, etag)
				}
			}
		})
	}

	for _, tc := range []struct {
		target string
		want   string
	}{
		{target: "/app.js?__v=" + appHash, want: cacheImmutable},
		{target: "/app.js?__v=stale", want: cacheRevalidate},
		{target: "/index-D3x7bijn.js", want: cacheImmutable},
	} {
		r := httptest.NewRequest(http.MethodHead, tc.target, nil)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != http.StatusOK || w.Body.Len() != 0 || w.Header().Get("Cache-Control") != tc.want {
			t.Errorf("HEAD %s = %d body=%d Cache-Control=%q, want %q", tc.target, w.Code, w.Body.Len(), w.Header().Get("Cache-Control"), tc.want)
		}
	}
}

func TestContentHashedPath(t *testing.T) {
	for _, tc := range []struct {
		path string
		want bool
	}{
		{path: "/index-D3x7bijn.js", want: true},
		{path: "/module-ES6BEMUI-SFtexZ8s.js", want: true},
		{path: "/assets/index-D3x7bijn.js", want: true},
		{path: "/global.css", want: false},
		{path: "/foo-1234567.js", want: false},
		{path: "/root.html", want: false},
	} {
		if got := contentHashedPath(tc.path); got != tc.want {
			t.Errorf("contentHashedPath(%q) = %v, want %v", tc.path, got, tc.want)
		}
	}
}

const browserAcceptForTest = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
