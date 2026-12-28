package toolkit

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	stdfs "io/fs"
	"sort"
	"strings"
	"testing"
	"time"
)

// memFS 是纯内存 FileSystem：证明 toolkit 只经 FileSystem 访问文件（vsh 宿主
// 换成 Invocation.FS 时行为一致），也顺带覆盖不落 OS 磁盘的路径。
type memFS struct {
	files map[string]string
	dirs  map[string]bool
}

func newMemFS() *memFS {
	return &memFS{files: map[string]string{}, dirs: map[string]bool{".": true, "/": true}}
}

func (m *memFS) ReadFile(_ context.Context, name string) ([]byte, error) {
	body, ok := m.files[cleanMem(name)]
	if !ok {
		return nil, &stdfs.PathError{Op: "open", Path: name, Err: stdfs.ErrNotExist}
	}
	return []byte(body), nil
}

func (m *memFS) Stat(_ context.Context, name string) (stdfs.FileInfo, error) {
	n := cleanMem(name)
	if _, ok := m.files[n]; ok {
		return memInfo{name: baseName(n), dir: false}, nil
	}
	if m.dirs[n] {
		return memInfo{name: baseName(n), dir: true}, nil
	}
	return nil, &stdfs.PathError{Op: "stat", Path: name, Err: stdfs.ErrNotExist}
}

func (m *memFS) ReadDir(_ context.Context, name string) ([]stdfs.DirEntry, error) {
	n := cleanMem(name)
	if !m.dirs[n] {
		return nil, &stdfs.PathError{Op: "readdir", Path: name, Err: stdfs.ErrNotExist}
	}
	seen := map[string]bool{}
	var entries []stdfs.DirEntry
	prefix := n + "/"
	for p := range m.files {
		if strings.HasPrefix(p, prefix) {
			rest := strings.TrimPrefix(p, prefix)
			if !strings.Contains(rest, "/") && !seen[rest] {
				seen[rest] = true
				entries = append(entries, memEntry{name: rest, dir: false})
			}
		}
	}
	for d := range m.dirs {
		if strings.HasPrefix(d, prefix) {
			rest := strings.TrimPrefix(d, prefix)
			if rest != "" && !strings.Contains(rest, "/") && !seen[rest] {
				seen[rest] = true
				entries = append(entries, memEntry{name: rest, dir: true})
			}
		}
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	return entries, nil
}

func (m *memFS) WriteFile(_ context.Context, name string, data []byte, _ stdfs.FileMode) error {
	m.files[cleanMem(name)] = string(data)
	return nil
}

func (m *memFS) MkdirAll(_ context.Context, name string, _ stdfs.FileMode) error {
	m.dirs[cleanMem(name)] = true
	return nil
}

func cleanMem(name string) string {
	for strings.Contains(name, "//") {
		name = strings.ReplaceAll(name, "//", "/")
	}
	return strings.TrimSuffix(name, "/")
}

func baseName(name string) string {
	if i := strings.LastIndex(name, "/"); i >= 0 {
		return name[i+1:]
	}
	return name
}

type memInfo struct {
	name string
	dir  bool
}

func (m memInfo) Name() string         { return m.name }
func (m memInfo) Size() int64          { return 0 }
func (m memInfo) Mode() stdfs.FileMode { return 0o644 }
func (m memInfo) ModTime() time.Time   { return time.Time{} }
func (m memInfo) IsDir() bool          { return m.dir }
func (m memInfo) Sys() any             { return nil }

type memEntry struct {
	name string
	dir  bool
}

func (m memEntry) Name() string                  { return m.name }
func (m memEntry) IsDir() bool                   { return m.dir }
func (m memEntry) Type() stdfs.FileMode          { return 0 }
func (m memEntry) Info() (stdfs.FileInfo, error) { return memInfo{name: m.name, dir: m.dir}, nil }

var _ FileSystem = (*memFS)(nil)

func loadLangs(t *testing.T, fsys FileSystem, path string) map[string]map[string]any {
	t.Helper()
	translations, err := LoadTranslations(context.Background(), fsys, path)
	if err != nil {
		t.Fatalf("LoadTranslations(%s) = %v", path, err)
	}
	return translations
}

func TestI18nScanReportsMissingAndWritesSortedFile(t *testing.T) {
	fsys := newMemFS()
	fsys.files["ui/index.html"] = `<body>{{ $t('b.key') }}{{ $t("a.key") }}{{ $t('_reserved') }}</body>`
	fsys.files["ui/langs.json"] = `{"zh-CN":{"b.key":"乙"},"en-US":{}}`
	fsys.dirs["ui"] = true

	var out bytes.Buffer
	opts := DefaultI18nOptions()
	if err := I18nScan(context.Background(), fsys, opts, &out); err != nil {
		t.Fatalf("I18nScan() = %v", err)
	}
	report := out.String()
	if !strings.Contains(report, "缺失 1 个 key") || !strings.Contains(report, "a.key") {
		t.Fatalf("report = %q, want missing a.key", report)
	}
	if !strings.Contains(report, "vhtml i18n add -json") {
		t.Fatalf("report = %q, want add suggestion", report)
	}

	translations := loadLangs(t, fsys, "ui/langs.json")
	// scan 只报告缺失，不写入缺失 key；已有 key 与配置语言必须保留。
	if translations["zh-CN"]["b.key"] != "乙" {
		t.Fatalf("langs.json = %+v, want existing b.key kept", translations)
	}
	if _, ok := translations["zh-CN"]["a.key"]; ok {
		t.Fatalf("langs.json = %+v, scan must not invent missing keys", translations)
	}
	if _, ok := translations["en-US"]; !ok {
		t.Fatalf("langs.json = %+v, want en-US present", translations)
	}
	// 默认语言第一
	body := fsys.files["ui/langs.json"]
	if !strings.HasPrefix(body, "{\n  \"zh-CN\"") {
		t.Fatalf("langs.json = %q, want zh-CN first", body)
	}
}

func TestI18nScanAutoRemoveKeepsReservedAndParentKeys(t *testing.T) {
	fsys := newMemFS()
	fsys.files["ui/index.html"] = `<body>{{ $t('used') }}{{ $t('group') }}</body>`
	fsys.files["ui/langs.json"] = `{"zh-CN":{"used":"值","group":"组","group.child":"子","stale":"旧","_reserved":"保留","empty":""},"en-US":{"used":"v","group":"g"}}`
	fsys.dirs["ui"] = true

	var out bytes.Buffer
	opts := DefaultI18nOptions()
	opts.AutoRemove = true
	if err := I18nScan(context.Background(), fsys, opts, &out); err != nil {
		t.Fatalf("I18nScan() = %v", err)
	}

	translations := loadLangs(t, fsys, "ui/langs.json")
	zh := translations["zh-CN"]
	for _, key := range []string{"used", "group", "group.child", "_reserved"} {
		if _, ok := zh[key]; !ok {
			t.Fatalf("key %q removed, want kept (used/parent/reserved)", key)
		}
	}
	if _, ok := zh["stale"]; ok {
		t.Fatalf("stale key kept after --autoremove: %+v", zh)
	}
}

func TestI18nScanSkipsExcludedDirs(t *testing.T) {
	fsys := newMemFS()
	fsys.files["ui/ok.html"] = `<body>{{ $t('ok') }}</body>`
	fsys.files["ui/skipme/x.html"] = `<body>{{ $t('should.skip') }}</body>`
	fsys.dirs["ui"] = true
	fsys.dirs["ui/skipme"] = true

	var out bytes.Buffer
	opts := DefaultI18nOptions()
	opts.Exclude = []string{"skipme"} // 无斜杠模式按目录名匹配（与旧 CLI 语义一致）
	if err := I18nScan(context.Background(), fsys, opts, &out); err != nil {
		t.Fatalf("I18nScan() = %v", err)
	}
	if strings.Contains(out.String(), "should.skip") {
		t.Fatalf("report = %q, excluded dirs must not be scanned", out.String())
	}
	if !strings.Contains(out.String(), "ok") {
		t.Fatalf("report = %q, want ok key scanned", out.String())
	}
}

func TestI18nScanMissingEntryIsError(t *testing.T) {
	fsys := newMemFS()
	if err := I18nScan(context.Background(), fsys, DefaultI18nOptions(), nil); err == nil {
		t.Fatal("I18nScan() = nil, want error for missing entry dir")
	} else if !errors.Is(err, stdfs.ErrNotExist) {
		t.Fatalf("I18nScan() = %v, want not-exist error", err)
	}
}

func TestI18nAddMergesAndCounts(t *testing.T) {
	fsys := newMemFS()
	fsys.files["ui/langs.json"] = `{"zh-CN":{"a":"甲"}}`
	fsys.dirs["ui"] = true

	var out bytes.Buffer
	added, err := I18nAdd(context.Background(), fsys, DefaultI18nOptions(), map[string]map[string]any{
		"zh-CN": {"b": "乙"},
		"en-US": {"a": "A", "b": "B"},
		"fr-FR": {"x": "X"}, // 未知语言：忽略
	}, &out)
	if err != nil {
		t.Fatalf("I18nAdd() = %v", err)
	}
	if added != 3 {
		t.Fatalf("added = %d, want 3 (unknown language ignored)", added)
	}
	if !strings.Contains(out.String(), "已添加/更新 3 条翻译") {
		t.Fatalf("out = %q", out.String())
	}

	translations := loadLangs(t, fsys, "ui/langs.json")
	if translations["zh-CN"]["b"] != "乙" || translations["en-US"]["a"] != "A" {
		t.Fatalf("translations = %+v", translations)
	}
	if _, ok := translations["fr-FR"]; ok {
		t.Fatalf("unknown language written: %+v", translations)
	}
}

func TestI18nAddCreatesDefaultOutput(t *testing.T) {
	fsys := newMemFS()
	if _, err := I18nAdd(context.Background(), fsys, DefaultI18nOptions(), map[string]map[string]any{
		"zh-CN": {"k": "值"},
	}, nil); err != nil {
		t.Fatalf("I18nAdd() = %v", err)
	}
	if _, ok := fsys.files["ui/langs.json"]; !ok {
		t.Fatalf("files = %+v, want default output ui/langs.json", fsys.files)
	}
}

func TestI18nLoadTranslationsMissingFileIsEmpty(t *testing.T) {
	translations, err := LoadTranslations(context.Background(), newMemFS(), "ui/langs.json")
	if err != nil {
		t.Fatalf("LoadTranslations() = %v", err)
	}
	if len(translations) != 0 {
		t.Fatalf("translations = %+v, want empty", translations)
	}
}

func TestI18nPluralObjectCountsAsTranslated(t *testing.T) {
	if IsEmptyValue(map[string]any{"one": "1", "other": "n"}) {
		t.Fatal("plural object must not count as empty")
	}
	if !IsEmptyValue(map[string]any{"one": "", "other": ""}) {
		t.Fatal("plural object with empty forms must count as empty")
	}
	if !IsEmptyValue("") || !IsEmptyValue(nil) {
		t.Fatal("empty string / nil must count as empty")
	}
}

func TestI18nSaveTranslationsOrderAndIndent(t *testing.T) {
	fsys := newMemFS()
	if err := SaveTranslations(context.Background(), fsys, "ui/langs.json", map[string]map[string]any{
		"en-US": {"b": "B", "a": "A"},
		"zh-CN": {"b": "乙", "a": "甲"},
	}, 2, true, "zh-CN"); err != nil {
		t.Fatalf("SaveTranslations() = %v", err)
	}
	body := fsys.files["ui/langs.json"]
	var decoded map[string]map[string]string
	if err := json.Unmarshal([]byte(body), &decoded); err != nil {
		t.Fatalf("langs.json = %q, error = %v", body, err)
	}
	if !strings.HasPrefix(body, "{\n  \"zh-CN\"") {
		t.Fatalf("langs.json = %q, want default language first", body)
	}
	if strings.Index(body, "\"a\"") > strings.Index(body, "\"b\"") {
		t.Fatalf("langs.json = %q, want sorted keys", body)
	}
}

func TestI18nScanDryRunReportsWithoutWriting(t *testing.T) {
	fsys := newMemFS()
	fsys.files["ui/index.html"] = `<body>{{ $t('a') }}{{ $t('b') }}</body>`
	fsys.files["ui/langs.json"] = `{"zh-CN":{"a":"甲"},"en-US":{}}`
	fsys.dirs["ui"] = true
	before := fsys.files["ui/langs.json"]

	var out bytes.Buffer
	opts := DefaultI18nOptions()
	opts.DryRun = true
	if err := I18nScan(context.Background(), fsys, opts, &out); err != nil {
		t.Fatalf("I18nScan() = %v", err)
	}
	if fsys.files["ui/langs.json"] != before {
		t.Fatalf("dry-run wrote langs.json: %q", fsys.files["ui/langs.json"])
	}
	report := out.String()
	if !strings.Contains(report, "缺失 1 个 key") || !strings.Contains(report, "- b") {
		t.Fatalf("report = %q, want missing-key report", report)
	}
	if !strings.Contains(report, "dry-run：未写回 ui/langs.json") {
		t.Fatalf("report = %q, want dry-run notice", report)
	}
}

func TestI18nScanDryRunWithAutoRemoveKeepsFile(t *testing.T) {
	fsys := newMemFS()
	fsys.files["ui/index.html"] = `<body>{{ $t('used') }}</body>`
	fsys.files["ui/langs.json"] = `{"zh-CN":{"used":"值","stale":"旧"},"en-US":{"used":"v"}}`
	fsys.dirs["ui"] = true
	before := fsys.files["ui/langs.json"]

	var out bytes.Buffer
	opts := DefaultI18nOptions()
	opts.AutoRemove = true
	opts.DryRun = true
	if err := I18nScan(context.Background(), fsys, opts, &out); err != nil {
		t.Fatalf("I18nScan() = %v", err)
	}
	if fsys.files["ui/langs.json"] != before {
		t.Fatalf("dry-run + autoremove wrote langs.json: %q", fsys.files["ui/langs.json"])
	}
	report := out.String()
	if !strings.Contains(report, "dry-run：将删除 1 个未引用的 key（未写回）") {
		t.Fatalf("report = %q, want dry-run removal notice", report)
	}
	if !strings.Contains(report, "未写回 ui/langs.json") {
		t.Fatalf("report = %q, want dry-run notice", report)
	}
}
