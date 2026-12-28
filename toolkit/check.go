package toolkit

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	stdfs "io/fs"
	"path"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/dop251/goja"
)

//go:embed check.bundle.js
var checkBundle string

// 退出码契约（与 `vhtml check` 冻结契约一致）：
// 0 = 无发现；1 = 有发现（E/W 任一）；2 = 工具故障。
const (
	ExitOK       = 0
	ExitFindings = 1
	ExitTool     = 2
)

// DefaultCheckTimeout 是单次检查的默认墙钟上限（防恶意/病态模板拖死宿主）。
const DefaultCheckTimeout = 60 * time.Second

var errCheckTimeout = errors.New("检查超时")

var (
	checkProgramOnce sync.Once
	checkProgram     *goja.Program
	checkProgramErr  error
)

func compiledChecker() (*goja.Program, error) {
	checkProgramOnce.Do(func() {
		checkProgram, checkProgramErr = goja.Compile("vhtml-check.js", checkBundle, false)
	})
	return checkProgram, checkProgramErr
}

// Finding 是单条检查发现，JSON 字段名是冻结契约（--json 输出）。
type Finding struct {
	File     string `json:"file"`
	Line     int    `json:"line"`
	Col      int    `json:"col"`
	Severity string `json:"severity"`
	Kind     string `json:"kind"`
	Message  string `json:"message"`
}

// CheckOptions 控制一次 Check。
type CheckOptions struct {
	// Paths 是要检查的文件或目录，缺省 ["."]。目录递归收集 .html，
	// 跳过 node_modules / dist / .git；显式传入的文件只收 .html 后缀。
	Paths []string
	// Stderr 接收路径级警告（路径不存在、无 .html 文件等）；nil 时丢弃。
	// 警告不是工具故障，不影响退出码。
	Stderr io.Writer
	// Timeout 是 JS 检查器的墙钟上限，<=0 用 DefaultCheckTimeout。
	Timeout time.Duration
}

type checkInput struct {
	Path  string `json:"path"`
	Text  string `json:"text,omitempty"`
	Error string `json:"error,omitempty"`
}

// CheckResult 是一次检查的结果。
type CheckResult struct {
	// Findings 是全部发现（无发现时是空切片，不是 nil）。
	Findings []Finding
	// Files 是实际参与检查的 .html 文件数；0 表示路径不存在或没有可检查的文件
	//（此时 Stderr 已收到警告，退出码仍为 0，调用方可据此决定是否输出 OK 行）。
	Files int
}

// Check 静态检查模板文件，返回全部发现。
//
// err != nil 只表示工具故障（检查器加载失败、超时、ctx 取消）；
// 模板有问题属于正常结果（Findings 非空，err == nil）。
// 单个文件读失败按旧契约降级成一条 kind=io 的 E 级发现，不算工具故障。
func Check(ctx context.Context, fsys FileSystem, opts CheckOptions) (CheckResult, error) {
	if fsys == nil {
		return CheckResult{}, errors.New("vhtml check: filesystem is required")
	}
	stderr := opts.Stderr
	if stderr == nil {
		stderr = io.Discard
	}
	paths := opts.Paths
	if len(paths) == 0 {
		paths = []string{"."}
	}

	var files []string
	for _, p := range paths {
		if err := collectHTML(ctx, fsys, p, &files); err != nil {
			fmt.Fprintf(stderr, "vhtml check: %v\n", err)
		}
	}
	if len(files) == 0 {
		fmt.Fprintln(stderr, "vhtml check: no .html files found")
		return CheckResult{Findings: []Finding{}}, nil
	}

	inputs := make([]checkInput, 0, len(files))
	for _, f := range files {
		in := checkInput{Path: f}
		data, err := fsys.ReadFile(ctx, f)
		if err != nil {
			in.Error = err.Error()
		} else {
			in.Text = string(data)
		}
		inputs = append(inputs, in)
	}

	payload, err := json.Marshal(map[string]any{"files": inputs})
	if err != nil {
		return CheckResult{}, fmt.Errorf("vhtml check: %w", err)
	}
	findings, err := runChecker(ctx, string(payload), opts.Timeout)
	if err != nil {
		return CheckResult{}, err
	}
	return CheckResult{Findings: findings, Files: len(files)}, nil
}

// collectHTML 收集 root 下的 .html；显式文件参数只收 .html 后缀。
func collectHTML(ctx context.Context, fsys FileSystem, root string, out *[]string) error {
	info, err := fsys.Stat(ctx, root)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		if strings.HasSuffix(root, ".html") {
			*out = append(*out, path.Clean(root))
		}
		return nil
	}
	walkHTML(ctx, fsys, path.Clean(root), out)
	return nil
}

// walkHTML 按名字序递归收集；子目录读失败按旧实现语义跳过（不致命）。
func walkHTML(ctx context.Context, fsys FileSystem, dir string, out *[]string) {
	entries, err := fsys.ReadDir(ctx, dir)
	if err != nil {
		return
	}
	slices.SortFunc(entries, func(a, b stdfs.DirEntry) int { return strings.Compare(a.Name(), b.Name()) })
	for _, e := range entries {
		name := path.Join(dir, e.Name())
		if e.IsDir() {
			switch e.Name() {
			case "node_modules", "dist", ".git":
				continue
			}
			walkHTML(ctx, fsys, name, out)
			continue
		}
		if strings.HasSuffix(name, ".html") {
			*out = append(*out, name)
		}
	}
}

func runChecker(ctx context.Context, payload string, timeout time.Duration) ([]Finding, error) {
	program, err := compiledChecker()
	if err != nil {
		return nil, fmt.Errorf("vhtml check: 编译检查器失败: %w", err)
	}
	if err := ctx.Err(); err != nil {
		return nil, fmt.Errorf("vhtml check: %w", err)
	}

	vm := goja.New()
	if _, err := vm.RunProgram(program); err != nil {
		return nil, fmt.Errorf("vhtml check: 加载检查器失败: %w", err)
	}
	run, ok := goja.AssertFunction(vm.Get("__vhtmlRunCheck"))
	if !ok {
		return nil, errors.New("vhtml check: 检查器入口 __vhtmlRunCheck 缺失")
	}

	if timeout <= 0 {
		timeout = DefaultCheckTimeout
	}
	// goja 的 Interrupt 可从其它 goroutine 调用；被中断的 VM 不再复用。
	done := make(chan struct{})
	defer close(done)
	timer := time.AfterFunc(timeout, func() { vm.Interrupt(errCheckTimeout) })
	defer timer.Stop()
	go func() {
		select {
		case <-ctx.Done():
			vm.Interrupt(ctx.Err())
		case <-done:
		}
	}()

	out, err := run(goja.Undefined(), vm.ToValue(payload))
	if err != nil {
		return nil, fmt.Errorf("vhtml check: %w", err)
	}
	var findings []Finding
	if err := json.Unmarshal([]byte(out.String()), &findings); err != nil {
		return nil, fmt.Errorf("vhtml check: 解析检查结果失败: %w", err)
	}
	if findings == nil {
		findings = []Finding{}
	}
	return findings, nil
}

// WriteText 按冻结文本契约输出：`<file>:<line>:<col> [E|W] <kind>: <message>`，
// 无发现时输出 `vhtml check: OK`。
func WriteText(w io.Writer, findings []Finding) error {
	if len(findings) == 0 {
		_, err := fmt.Fprintln(w, "vhtml check: OK")
		return err
	}
	for _, f := range findings {
		if _, err := fmt.Fprintf(w, "%s:%d:%d [%s] %s: %s\n",
			f.File, f.Line, f.Col, f.Severity, f.Kind, f.Message); err != nil {
			return err
		}
	}
	return nil
}

// WriteJSON 按冻结 JSON 契约输出 findings 数组（无发现时是 `[]`）。
func WriteJSON(w io.Writer, findings []Finding) error {
	if findings == nil {
		findings = []Finding{}
	}
	data, err := json.MarshalIndent(findings, "", " ")
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(w, string(data))
	return err
}

// ExitCode 把检查结果映射到退出码契约。
func ExitCode(findings []Finding, err error) int {
	if err != nil {
		return ExitTool
	}
	if len(findings) > 0 {
		return ExitFindings
	}
	return ExitOK
}
