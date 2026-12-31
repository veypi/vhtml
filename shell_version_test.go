package vhtml

import (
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

	// frameworkVersion 必须与 /v/vhtml.min.js 响应头的 vhtml-version 一致。
	frameworkRoot := vigo.NewRouter()
	frameworkRoot.Extend("v", Router)
	entry := requestRouter(t, frameworkRoot, http.MethodGet, "/v/vhtml.min.js", nil)
	if entry.Code != http.StatusOK {
		t.Fatalf("GET /v/vhtml.min.js = %d", entry.Code)
	}
	if got := entry.Header().Get("Vhtml-Version"); got != frameworkVersion {
		t.Fatalf("Vhtml-Version = %q, want frameworkVersion %q", got, frameworkVersion)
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
