package vhtml

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"testing/fstest"

	"github.com/veypi/vigo/static"
)

func manifestFixture() fstest.MapFS {
	return fstest.MapFS{
		"manifest.json": &fstest.MapFile{Data: []byte(`{"schema":1,"deps":{"env.js":["manual.js"]}}`)},
		"root.html":     &fstest.MapFile{Data: []byte(`<html><body>shell</body></html>`)},
		"env.js":        &fstest.MapFile{Data: []byte(`import './a.js'; import x from './manual.js'; import('./dynamic.js'); export { x } from './b.js'`)},
		"a.js":          &fstest.MapFile{Data: []byte(`export * from "./b.js"`)},
		"b.js":          &fstest.MapFile{Data: []byte(`export const b = 1`)},
		"manual.js":     &fstest.MapFile{Data: []byte(`export default 1`)},
		"dynamic.js":    &fstest.MapFile{Data: []byte(`export default 2`)},
		"external.js":   &fstest.MapFile{Data: []byte(`import x from 'package'; import y from '@/outside.js'; export { x, y }`)},
		"page.html": &fstest.MapFile{Data: []byte(`<html><body><script setup>
import A from './a.js'
import { b } from './b.js'
</script><script>import './dynamic.js'</script></body></html>`)},
	}
}

func manifestDeps(t *testing.T, data []byte) map[string][]string {
	t.Helper()
	var manifest moduleManifest
	if err := json.Unmarshal(data, &manifest); err != nil {
		t.Fatal(err)
	}
	if manifest.Schema != 1 {
		t.Fatalf("schema = %d, want 1", manifest.Schema)
	}
	return manifest.Deps
}

func hasManifestDep(items []string, target string) bool {
	for _, item := range items {
		if item == target {
			return true
		}
	}
	return false
}

func TestBuildModuleManifest(t *testing.T) {
	fixture := manifestFixture()
	hashes := manifestHashes(embedETags(fixture))
	data := buildModuleManifest(fixture, hashes)
	var parsed moduleManifest
	if err := json.Unmarshal(data, &parsed); err != nil {
		t.Fatal(err)
	}
	if len(parsed.Hashes) != len(hashes) || parsed.Hashes["a.js"] == "" {
		t.Fatalf("manifest hashes = %v, want %v", parsed.Hashes, hashes)
	}
	for name, h := range parsed.Hashes {
		if len(h) != 12 {
			t.Errorf("hashes[%q] = %q, want 12 hex chars", name, h)
		}
	}
	deps := manifestDeps(t, data)
	for _, tc := range []struct {
		source string
		target string
	}{
		{"env.js", "a.js"},
		{"env.js", "b.js"},
		{"env.js", "manual.js"},
		{"a.js", "b.js"},
		{"page.html", "a.js"},
		{"page.html", "b.js"},
	} {
		if !hasManifestDep(deps[tc.source], tc.target) {
			t.Errorf("deps[%q] = %v, missing %q", tc.source, deps[tc.source], tc.target)
		}
	}
	if hasManifestDep(deps["env.js"], "dynamic.js") {
		t.Error("dynamic import must remain normal runtime discovery")
	}
	if hasManifestDep(deps["page.html"], "dynamic.js") {
		t.Error("non-setup script must not enter the setup preload graph")
	}
	if len(deps["external.js"]) != 0 {
		t.Errorf("external imports entered graph: %v", deps["external.js"])
	}
}

func TestModuleManifestOptInAndFallback(t *testing.T) {
	if got := buildModuleManifest(fstest.MapFS{
		"env.js": &fstest.MapFile{Data: []byte(`import './a.js'`)},
		"a.js":   &fstest.MapFile{Data: []byte(`export default 1`)},
	}, nil); got != nil {
		t.Fatalf("missing opt-in generated %s", got)
	}
	for _, raw := range []string{`{"schema":2}`, `{bad`} {
		if got := buildModuleManifest(fstest.MapFS{
			"manifest.json": &fstest.MapFile{Data: []byte(raw)},
			"env.js":        &fstest.MapFile{Data: []byte(`export default 1`)},
		}, nil); got != nil {
			t.Errorf("invalid opt-in %q generated %s", raw, got)
		}
	}
}

func TestGeneratedManifestHandler(t *testing.T) {
	baseFS := manifestFixture()
	etags := embedETags(baseFS)
	hashes := manifestHashes(etags)
	fsys := withModuleManifest(baseFS, etags, hashes)
	handler := static.NewHandler(fsys, static.WithETagCache(etags), moduleCacheControl(hashes))
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		r := httptest.NewRequest(method, "/manifest.json", nil)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != http.StatusOK {
			t.Fatalf("%s status = %d", method, w.Code)
		}
		if got := w.Header().Get("Cache-Control"); got != cacheRevalidate {
			t.Errorf("%s Cache-Control = %q", method, got)
		}
		if got := w.Header().Get("ETag"); got != etags["manifest.json"] {
			t.Errorf("%s ETag = %q, want %q", method, got, etags["manifest.json"])
		}
		if method == http.MethodHead && w.Body.Len() != 0 {
			t.Errorf("HEAD wrote %d body bytes", w.Body.Len())
		}
		if method == http.MethodGet {
			manifestDeps(t, w.Body.Bytes())
		}
	}
}

func BenchmarkBuildModuleManifestDir(b *testing.B) {
	root := os.Getenv("VHTML_MANIFEST_BENCH_DIR")
	if root == "" {
		b.Skip("set VHTML_MANIFEST_BENCH_DIR to an application ui directory")
	}
	base := os.DirFS(root)
	hashes := manifestHashes(embedETags(base))
	var data []byte
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		data = buildModuleManifest(base, hashes)
		if data == nil {
			b.Fatal("manifest was not generated")
		}
	}
	b.ReportMetric(float64(len(data)), "manifest_bytes")
	var manifest moduleManifest
	if json.Unmarshal(data, &manifest) == nil {
		b.ReportMetric(float64(len(manifest.Deps)), "source_files")
	}
}

func BenchmarkBuildModuleManifest(b *testing.B) {
	files := fstest.MapFS{
		"manifest.json": &fstest.MapFile{Data: []byte(`{"schema":1}`)},
	}
	for i := 0; i < 50; i++ {
		code := `export default 1`
		if i > 0 {
			code = fmt.Sprintf(`import './m%02d.js'; export default %d`, i-1, i)
		}
		files[fmt.Sprintf("m%02d.js", i)] = &fstest.MapFile{Data: []byte(code)}
	}
	files["env.js"] = &fstest.MapFile{Data: []byte(`import './m49.js'`)}
	hashes := manifestHashes(embedETags(files))
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		if data := buildModuleManifest(files, hashes); data == nil {
			b.Fatal("manifest was not generated")
		}
	}
}
