package toolkit

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func newTestFS(t *testing.T, files map[string]string) FileSystem {
	t.Helper()
	root := t.TempDir()
	for name, body := range files {
		full := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatalf("MkdirAll(%s) = %v", full, err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatalf("WriteFile(%s) = %v", full, err)
		}
	}
	return OSFS{Root: root}
}

func runCheckText(t *testing.T, fsys FileSystem, paths ...string) (string, CheckResult, error) {
	t.Helper()
	var stderr bytes.Buffer
	res, err := Check(context.Background(), fsys, CheckOptions{Paths: paths, Stderr: &stderr})
	var out bytes.Buffer
	if err == nil {
		if werr := WriteText(&out, res.Findings); werr != nil {
			t.Fatalf("WriteText() = %v", werr)
		}
	}
	return out.String() + stderr.String(), res, err
}

func TestCheckCleanTemplate(t *testing.T) {
	fsys := newTestFS(t, map[string]string{
		"ui/index.html": `<!DOCTYPE html><html><body>
  <v-card v-for="it in items"><span :title="it.name">{{ it.title }}</span></v-card>
  <script setup>items = []; load = async () => { items = await $fetch('api/list') }</script>
</body></html>`,
	})
	text, res, err := runCheckText(t, fsys, "ui")
	if err != nil {
		t.Fatalf("Check() err = %v", err)
	}
	if len(res.Findings) != 0 {
		t.Fatalf("findings = %+v, want none", res.Findings)
	}
	if res.Files != 1 {
		t.Fatalf("Files = %d, want 1", res.Files)
	}
	if !strings.Contains(text, "vhtml check: OK") {
		t.Fatalf("output = %q, want OK line", text)
	}
	if code := ExitCode(res.Findings, err); code != ExitOK {
		t.Fatalf("ExitCode = %d, want %d", code, ExitOK)
	}
}

func TestCheckRejectsNonStaticTwoWayBinding(t *testing.T) {
	fsys := newTestFS(t, map[string]string{
		"page.html": `<body><input v:value="items[index]"></body>`,
	})
	_, res, err := runCheckText(t, fsys, "page.html")
	if err != nil {
		t.Fatalf("Check() err = %v", err)
	}
	if len(res.Findings) != 1 {
		t.Fatalf("findings = %+v, want 1", res.Findings)
	}
	f := res.Findings[0]
	if f.Severity != "E" || f.Kind != "syntax" || !strings.Contains(f.Message, "static property path") {
		t.Fatalf("finding = %+v, want E/syntax static property path", f)
	}
	if f.File != "page.html" {
		t.Fatalf("finding.File = %q, want page.html", f.File)
	}
	if code := ExitCode(res.Findings, err); code != ExitFindings {
		t.Fatalf("ExitCode = %d, want %d", code, ExitFindings)
	}
}

func TestCheckDetectsSyntaxDirectiveAndStructure(t *testing.T) {
	fsys := newTestFS(t, map[string]string{
		"bad.html": "<body>\n" +
			"  <p>{{ foo bar baz ( }}</p>\n" +
			"  <span v-html=\"raw\"></span>\n" +
			"  <div v-fo=\"x\"></div>\n" +
			"  <div>\n" +
			"</body>",
	})
	_, res, err := runCheckText(t, fsys, "bad.html")
	if err != nil {
		t.Fatalf("Check() err = %v", err)
	}
	kinds := map[string]string{}
	for _, f := range res.Findings {
		kinds[f.Kind] = f.Severity
	}
	if kinds["syntax"] != "E" {
		t.Fatalf("missing E/syntax finding: %+v", res.Findings)
	}
	if kinds["directive"] == "" {
		t.Fatalf("missing directive finding: %+v", res.Findings)
	}
	if kinds["structure"] != "W" {
		t.Fatalf("missing W/structure finding: %+v", res.Findings)
	}
	var sawVHTML bool
	for _, f := range res.Findings {
		if strings.Contains(f.Message, "v-html only works on <div>") {
			sawVHTML = true
		}
	}
	if !sawVHTML {
		t.Fatalf("missing v-html non-div finding: %+v", res.Findings)
	}
}

func TestCheckSkipsGoTemplatesAndNoiseDirs(t *testing.T) {
	fsys := newTestFS(t, map[string]string{
		"root.html":               `<body>{{.Name}} {{ foo bar baz ( }}</body>`,
		"node_modules/dep/a.html": `<body>{{ foo bar baz ( }}</body>`,
		"dist/b.html":             `<body>{{ foo bar baz ( }}</body>`,
		".git/c.html":             `<body>{{ foo bar baz ( }}</body>`,
		"ui/notes.txt":            "not html",
		"ui/ok.html":              `<body>{{ ok }}</body>`,
	})
	_, res, err := runCheckText(t, fsys, ".")
	if err != nil {
		t.Fatalf("Check() err = %v", err)
	}
	if len(res.Findings) != 0 {
		t.Fatalf("findings = %+v, want none (go-template + noise dirs must be skipped)", res.Findings)
	}
	if res.Files != 2 {
		t.Fatalf("Files = %d, want 2 (root.html + ui/ok.html)", res.Files)
	}
}

func TestCheckMissingPathWarnsWithoutToolFailure(t *testing.T) {
	fsys := newTestFS(t, map[string]string{"ui/ok.html": `<body>{{ ok }}</body>`})
	text, res, err := runCheckText(t, fsys, "nope")
	if err != nil {
		t.Fatalf("Check() err = %v", err)
	}
	if len(res.Findings) != 0 {
		t.Fatalf("findings = %+v, want none", res.Findings)
	}
	if res.Files != 0 {
		t.Fatalf("Files = %d, want 0", res.Files)
	}
	if !strings.Contains(text, "vhtml check:") || !strings.Contains(text, "no .html files found") {
		t.Fatalf("output = %q, want path warning + no-files warning", text)
	}
	if code := ExitCode(res.Findings, err); code != ExitOK {
		t.Fatalf("ExitCode = %d, want %d", code, ExitOK)
	}
}

type readFailFS struct {
	FileSystem
	fail string
}

func (r readFailFS) ReadFile(ctx context.Context, name string) ([]byte, error) {
	if name == r.fail {
		return nil, errors.New("permission denied")
	}
	return r.FileSystem.ReadFile(ctx, name)
}

func TestCheckUnreadableFileBecomesIOFinding(t *testing.T) {
	base := newTestFS(t, map[string]string{"ui/a.html": `<body>{{ ok }}</body>`})
	_, res, err := runCheckText(t, readFailFS{FileSystem: base, fail: "ui/a.html"}, "ui")
	if err != nil {
		t.Fatalf("Check() err = %v", err)
	}
	if len(res.Findings) != 1 || res.Findings[0].Kind != "io" || res.Findings[0].Severity != "E" {
		t.Fatalf("findings = %+v, want single E/io", res.Findings)
	}
}

func TestCheckReportsColumnInUTF16Units(t *testing.T) {
	fsys := newTestFS(t, map[string]string{
		"cjk.html": "<body>中文中文 {{ foo bar baz ( }}</body>",
	})
	_, res, err := runCheckText(t, fsys, "cjk.html")
	if err != nil {
		t.Fatalf("Check() err = %v", err)
	}
	if len(res.Findings) != 1 {
		t.Fatalf("findings = %+v, want 1", res.Findings)
	}
	// "<body>" 6 + 4 个汉字（UTF-16 各 1）= 10，空格占第 11 列，插值 {{ 从第 12 列开始。
	if res.Findings[0].Line != 1 || res.Findings[0].Col != 12 {
		t.Fatalf("finding at %d:%d, want 1:12 (UTF-16 column parity with node runner)", res.Findings[0].Line, res.Findings[0].Col)
	}
}

func TestWriteJSONEmitsEmptyArray(t *testing.T) {
	var out bytes.Buffer
	if err := WriteJSON(&out, nil); err != nil {
		t.Fatalf("WriteJSON() = %v", err)
	}
	if got := strings.TrimSpace(out.String()); got != "[]" {
		t.Fatalf("WriteJSON(nil) = %q, want []", got)
	}
}

func TestCheckHonoursCancelledContext(t *testing.T) {
	fsys := newTestFS(t, map[string]string{"ui/a.html": `<body>{{ ok }}</body>`})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	res, err := Check(ctx, fsys, CheckOptions{Paths: []string{"ui"}})
	if err == nil {
		t.Fatalf("Check() = %+v, want context error", res)
	}
	if code := ExitCode(res.Findings, err); code != ExitTool {
		t.Fatalf("ExitCode = %d, want %d", code, ExitTool)
	}
}

func TestCheckNilFilesystemIsToolFailure(t *testing.T) {
	if _, err := Check(context.Background(), nil, CheckOptions{}); err == nil {
		t.Fatal("Check(nil fs) = nil error, want tool failure")
	}
}

var _ FileSystem = OSFS{}
