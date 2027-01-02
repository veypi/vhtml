package vhtml

import (
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/veypi/vigo"
)

func TestShellFrameworkEntryCarriesVersionParam(t *testing.T) {
	if os.Getenv("debug") != "" {
		t.Skip("debug mode serves framework assets from disk without version tokens")
	}
	if frameworkVersion == "" {
		t.Fatal("frameworkVersion is empty in embed build")
	}

	// frameworkVersion 是 vhtml.min.js 自身在 /v manifest hashes 里的文件 hash，
	// 不再下发 vhtml-version 响应头。
	frameworkRoot := vigo.NewRouter()
	frameworkRoot.Extend("v", Router)
	entry := requestRouter(t, frameworkRoot, http.MethodGet, "/v/vhtml.min.js", nil)
	if entry.Code != http.StatusOK {
		t.Fatalf("GET /v/vhtml.min.js = %d", entry.Code)
	}
	if got := entry.Header().Get("Vhtml-Version"); got != "" {
		t.Fatalf("Vhtml-Version header must be removed, got %q", got)
	}

	manifestRes := requestRouter(t, frameworkRoot, http.MethodGet, "/v/manifest.json", nil)
	if manifestRes.Code != http.StatusOK {
		t.Fatalf("GET /v/manifest.json = %d", manifestRes.Code)
	}
	var manifest moduleManifest
	if err := json.Unmarshal(manifestRes.Body.Bytes(), &manifest); err != nil {
		t.Fatal(err)
	}
	if got := manifest.Hashes["vhtml.min.js"]; got != frameworkVersion {
		t.Fatalf("hashes[vhtml.min.js] = %q, want frameworkVersion %q", got, frameworkVersion)
	}

	versioned := requestRouter(t, frameworkRoot, http.MethodGet, "/v/vhtml.min.js?__v="+frameworkVersion, nil)
	if versioned.Code != http.StatusOK || versioned.Header().Get("Cache-Control") != cacheImmutable {
		t.Fatalf("GET /v/vhtml.min.js?__v=<hash> = %d Cache-Control=%q, want 200 immutable", versioned.Code, versioned.Header().Get("Cache-Control"))
	}
	if versioned.Body.String() != entry.Body.String() {
		t.Fatal("versioned vhtml.min.js body differs from unversioned body")
	}

	// WrapUI 壳：模板入口必须带 ?__v=<frameworkVersion>。
	uiRouter := vigo.NewRouter()
	WrapUI(uiRouter, uifs)
	shell := requestRouter(t, uiRouter, http.MethodGet, "/", map[string]string{"Accept": browserAcceptForTest})
	if shell.Code != http.StatusOK {
		t.Fatalf("GET / shell = %d", shell.Code)
	}
	want := `from "/vhtml.min.js?__v=` + frameworkVersion + `"`
	body := strings.ReplaceAll(shell.Body.String(), `\/`, "/")
	if !strings.Contains(body, want) {
		t.Fatalf("WrapUI shell missing versioned entry %q:\n%s", want, shell.Body.String())
	}

	// SpaConfig（供 UFS / skills 壳回落注入）也必须带同一 frameworkVersion。
	cfgRouter := vigo.NewRouter()
	_, _, attrsFn := SpaConfig(cfgRouter, uifs)
	attrs := attrsFn()
	if got := attrs["frameworkVersion"]; got != frameworkVersion {
		t.Fatalf("SpaConfig frameworkVersion = %v, want %q", got, frameworkVersion)
	}
}
