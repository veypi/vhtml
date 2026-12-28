// Package toolkit 是 vhtml 工具面的纯 Go 库形态：模板静态检查（check）与
// i18n 管理（scan/add）以库函数暴露，文件访问经 FileSystem 抽象。
//
// 设计目标：让 vsh 之类的宿主把 vhtml 工具注册成进程内虚拟命令——
// 无需 Node、无需本机 Go 工具链、无需现场编译，也不引入 vhtml 根包的
// HTTP Router 初始化副作用（根包 //go:embed 了整套 ui/src/dist）。
//
// 检查语义与运行时一致：表达式由 src/compile.js（DOM-free 纯编译核）
// 编译，只编译不执行；检查逻辑本体在 toolkit/js/check_core.mjs，
// 由 toolkit/build.mjs 预打包成 check.bundle.js 后 //go:embed 进本包，
// 运行时在 goja 虚拟机内执行，与 Node 入口 cli/vhtml/check.mjs 共用同一份实现。
package toolkit

import (
	"context"
	stdfs "io/fs"
	"os"
	"path/filepath"
)

// FileSystem 是 toolkit 需要的最小文件访问面。
//
// 名字一律是斜杠分隔路径；相对路径由实现自行解析
// （OSFS 相对 Root 或进程工作目录；vsh 宿主相对 Invocation 的工作目录）。
// 宿主适配层负责把名字映射到自己的文件系统与权限/配额模型。
type FileSystem interface {
	ReadFile(ctx context.Context, name string) ([]byte, error)
	Stat(ctx context.Context, name string) (stdfs.FileInfo, error)
	ReadDir(ctx context.Context, name string) ([]stdfs.DirEntry, error)
	WriteFile(ctx context.Context, name string, data []byte, perm stdfs.FileMode) error
	MkdirAll(ctx context.Context, name string, perm stdfs.FileMode) error
}

// OSFS 把 toolkit 的斜杠路径映射到进程文件系统。
// Root 为空时相对进程当前工作目录解析。
type OSFS struct {
	Root string
}

func (o OSFS) path(name string) string {
	if o.Root == "" {
		return filepath.FromSlash(name)
	}
	return filepath.Join(o.Root, filepath.FromSlash(name))
}

// ReadFile 读取整个文件。
func (o OSFS) ReadFile(_ context.Context, name string) ([]byte, error) {
	return os.ReadFile(o.path(name))
}

// Stat 取文件信息。
func (o OSFS) Stat(_ context.Context, name string) (stdfs.FileInfo, error) {
	return os.Stat(o.path(name))
}

// ReadDir 列目录（按名字排序）。
func (o OSFS) ReadDir(_ context.Context, name string) ([]stdfs.DirEntry, error) {
	return os.ReadDir(o.path(name))
}

// WriteFile 写整个文件（覆盖）。
func (o OSFS) WriteFile(_ context.Context, name string, data []byte, perm stdfs.FileMode) error {
	return os.WriteFile(o.path(name), data, perm)
}

// MkdirAll 递归建目录。
func (o OSFS) MkdirAll(_ context.Context, name string, perm stdfs.FileMode) error {
	return os.MkdirAll(o.path(name), perm)
}
