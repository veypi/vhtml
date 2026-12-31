package vhtml

import (
	"bytes"
	"crypto/sha1"
	"encoding/json"
	"fmt"
	"io/fs"
	"path"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/veypi/vigo/static"
)

// manifest.json is an optional preload hint, never a loading authority. The
// static file opts a module in; embed builds replace its response with the
// dependency graph discovered from the actual JS and HTML sources.
type moduleManifest struct {
	Schema int                 `json:"schema"`
	Deps   map[string][]string `json:"deps"`
	Hashes map[string]string   `json:"hashes"`
}

var (
	setupScriptPattern = regexp.MustCompile(`(?is)<script\b[^>]*\bsetup\b[^>]*>(.*?)</script>`)
	importPatterns     = []*regexp.Regexp{
		regexp.MustCompile(`(?s)\bimport\s*'([^']+)'`),
		regexp.MustCompile(`(?s)\bimport\s*"([^"]+)"`),
		regexp.MustCompile(`(?s)\b(?:import|export)\s+[^;]*?\sfrom\s*'([^']+)'`),
		regexp.MustCompile(`(?s)\b(?:import|export)\s+[^;]*?\sfrom\s*"([^"]+)"`),
	}
)

func manifestImports(source string, code string) []string {
	if strings.HasSuffix(source, ".html") {
		matches := setupScriptPattern.FindAllStringSubmatch(code, -1)
		var blocks []string
		for _, match := range matches {
			blocks = append(blocks, match[1])
		}
		code = strings.Join(blocks, "\n")
	}
	seen := make(map[string]bool)
	var out []string
	for _, pattern := range importPatterns {
		for _, match := range pattern.FindAllStringSubmatch(code, -1) {
			if !seen[match[1]] {
				seen[match[1]] = true
				out = append(out, match[1])
			}
		}
	}
	return out
}

func manifestTarget(fsys fs.FS, source, specifier string) string {
	// Dynamic imports, bare packages, external URLs and platform escapes are not
	// part of this hint graph. A missed edge only means normal discovery later.
	if specifier == "" || strings.ContainsAny(specifier, "?#") ||
		(!strings.HasPrefix(specifier, "/") && !strings.HasPrefix(specifier, "./") && !strings.HasPrefix(specifier, "../")) {
		return ""
	}
	var name string
	if strings.HasPrefix(specifier, "/") {
		name = strings.TrimPrefix(specifier, "/")
	} else {
		name = path.Join(path.Dir(source), specifier)
	}
	name = path.Clean(name)
	if path.Ext(name) == "" {
		name += ".js"
	}
	if !fs.ValidPath(name) || (path.Ext(name) != ".js" && path.Ext(name) != ".mjs") {
		return ""
	}
	info, err := fs.Stat(fsys, name)
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}
	return name
}

func manifestSource(fsys fs.FS, name string) string {
	name = path.Clean(strings.TrimPrefix(name, "/"))
	if !fs.ValidPath(name) {
		return ""
	}
	ext := path.Ext(name)
	if ext != ".js" && ext != ".mjs" && ext != ".html" {
		return ""
	}
	info, err := fs.Stat(fsys, name)
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}
	return name
}

func addManifestEdge(fsys fs.FS, deps map[string]map[string]bool, source, specifier string) {
	source = manifestSource(fsys, source)
	target := manifestTarget(fsys, source, specifier)
	if source == "" || target == "" || target == source {
		return
	}
	if deps[source] == nil {
		deps[source] = make(map[string]bool)
	}
	deps[source][target] = true
}

// buildModuleManifest returns nil when the module did not opt in or the static
// opt-in is not schema 1. Scanning is deliberately best effort: an unparsed or
// missing dependency merely falls back to the existing runtime import tree.
func buildModuleManifest(fsys fs.FS, hashes map[string]string) []byte {
	raw, err := fs.ReadFile(fsys, "manifest.json")
	if err != nil {
		return nil
	}
	var base moduleManifest
	if json.Unmarshal(raw, &base) != nil || (base.Schema != 0 && base.Schema != 1) {
		return nil
	}
	edges := make(map[string]map[string]bool)
	_ = fs.WalkDir(fsys, ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return nil
		}
		ext := path.Ext(name)
		if ext != ".js" && ext != ".mjs" && ext != ".html" {
			return nil
		}
		data, err := fs.ReadFile(fsys, name)
		if err != nil {
			return nil
		}
		for _, specifier := range manifestImports(name, string(data)) {
			addManifestEdge(fsys, edges, name, specifier)
		}
		return nil
	})
	for source, items := range base.Deps {
		for _, specifier := range items {
			addManifestEdge(fsys, edges, source, specifier)
		}
	}
	deps := make(map[string][]string)
	for source, targets := range edges {
		items := make([]string, 0, len(targets))
		for target := range targets {
			items = append(items, target)
		}
		sort.Strings(items)
		deps[source] = items
	}
	if hashes == nil {
		hashes = map[string]string{}
	}
	data, err := json.Marshal(moduleManifest{Schema: 1, Deps: deps, Hashes: hashes})
	if err != nil {
		return nil
	}
	return data
}

// generatedManifestFS overlays exactly one file; every other path misses so
// static.NewMultiFS can fall through to the original module FS.
type generatedManifestFS struct{ data []byte }

func (f generatedManifestFS) Open(name string) (fs.File, error) {
	if name != "manifest.json" {
		return nil, &fs.PathError{Op: "open", Path: name, Err: fs.ErrNotExist}
	}
	return &generatedManifestFile{Reader: bytes.NewReader(f.data), size: int64(len(f.data))}, nil
}

type generatedManifestFile struct {
	*bytes.Reader
	size int64
}

func (f *generatedManifestFile) Close() error { return nil }
func (f *generatedManifestFile) Stat() (fs.FileInfo, error) {
	return generatedManifestInfo{size: f.size}, nil
}

type generatedManifestInfo struct{ size int64 }

func (i generatedManifestInfo) Name() string           { return "manifest.json" }
func (i generatedManifestInfo) Size() int64            { return i.size }
func (i generatedManifestInfo) Mode() fs.FileMode      { return 0o444 }
func (i generatedManifestInfo) ModTime() (t time.Time) { return }
func (i generatedManifestInfo) IsDir() bool            { return false }
func (i generatedManifestInfo) Sys() any               { return nil }

func withModuleManifest(fsys fs.FS, etags map[string]string, hashes map[string]string) fs.FS {
	data := buildModuleManifest(fsys, hashes)
	if data == nil {
		return fsys
	}
	etags["manifest.json"] = fmt.Sprintf(`"%x"`, sha1.Sum(data))
	return static.NewMultiFS(generatedManifestFS{data: data}, fsys)
}
