package vhtml

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"

	"github.com/veypi/vigo/static"
)

func TestModuleCacheControl(t *testing.T) {
	h := static.NewHandler(fstest.MapFS{
		"app.js":            &fstest.MapFile{Data: []byte("export default 1")},
		"index-D3x7bijn.js": &fstest.MapFile{Data: []byte("export default 2")},
		"manifest.json":     &fstest.MapFile{Data: []byte(`{"schema":1}`)},
		"root.html":         &fstest.MapFile{Data: []byte("<html>shell</html>")},
		"docs/guide.txt":    &fstest.MapFile{Data: []byte("guide")},
	}, static.WithSPA("root.html", nil, nil), static.WithSPACacheControl(cacheRevalidate), moduleCacheControl())

	cases := []struct {
		name   string
		target string
		accept string
		want   string
	}{
		{name: "current query is not a cache identity", target: "/app.js?__v=v1", want: cacheRevalidate},
		{name: "stale version", target: "/app.js?__v=old", want: cacheRevalidate},
		{name: "missing version", target: "/app.js", want: cacheRevalidate},
		{name: "bootstrap probe", target: "/app.js?__v=nonce", want: cacheRevalidate},
		{name: "repeated version", target: "/app.js?__v=v1&__v=v1", want: cacheRevalidate},
		{name: "manifest always revalidates", target: "/manifest.json?__v=v1", want: cacheRevalidate},
		{name: "raw shell always revalidates", target: "/root.html?__v=v1", want: cacheRevalidate},
		{name: "SPA navigation always revalidates", target: "/route?__v=v1", accept: browserAcceptForTest, want: cacheRevalidate},
		{name: "raw root shell always revalidates", target: "/?__v=v1", want: cacheRevalidate},
		{name: "raw directory shell always revalidates", target: "/docs?__v=v1", want: cacheRevalidate},
		{name: "hashed path current version", target: "/index-D3x7bijn.js?__v=v1", want: cacheImmutable},
		{name: "hashed path without version", target: "/index-D3x7bijn.js", want: cacheImmutable},
		{name: "hashed path ignores stale query", target: "/index-D3x7bijn.js?__v=old", want: cacheImmutable},
		{name: "hashed path with bootstrap token", target: "/index-D3x7bijn.js?__v=nonce", want: cacheImmutable},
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
		})
	}

	for _, tc := range []struct {
		target string
		want   string
	}{
		{target: "/app.js?__v=v1", want: cacheRevalidate},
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
