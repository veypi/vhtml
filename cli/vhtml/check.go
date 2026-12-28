//
// check.go
// Copyright (C) 2024 veypi <i@veypi.com>
// 2025-11-17 13:55:38
// Distributed under terms of the MIT license.
//

package main

import (
	"context"
	"fmt"
	"os"

	"github.com/veypi/vhtml/toolkit"
	"github.com/veypi/vigo/flags"
)

// checkOpts check 子命令选项（--json 输出 findings 数组）
type checkOpts struct {
	JSON bool `json:"json" desc:"JSON 输出 findings 数组（默认 text 每行一条）"`
}

// exitCodeError 让子命令显式控制进程退出码（发现=1 / 工具故障=2），
// 不被 main 的通用错误分支统一压成 1。
type exitCodeError struct {
	code int
}

func (e exitCodeError) Error() string {
	return fmt.Sprintf("exit status %d", e.code)
}

// runCheck 模板静态检查：文件收集与输出在 Go 侧，检查逻辑由 toolkit 内嵌的
// goja 运行编译核（与 Node 入口 cli/vhtml/check.mjs 共用同一份检查实现）。
// 不再需要 node 进程、临时目录或磁盘上的 src/compile.js。
//
// 退出码契约：0 = 无发现；1 = 有发现（E/W 任一）；2 = 工具故障。
func runCheck(cmd *flags.Flags, opts *checkOpts) error {
	var paths []string
	for i := 0; i < cmd.NArg(); i++ {
		paths = append(paths, cmd.Arg(i))
	}

	result, err := toolkit.Check(context.Background(), toolkit.OSFS{}, toolkit.CheckOptions{
		Paths:  paths,
		Stderr: os.Stderr,
	})
	if err != nil {
		fmt.Fprintf(os.Stderr, "vhtml check: %v\n", err)
		return exitCodeError{code: toolkit.ExitTool}
	}
	// 没有任何可检查文件：警告已在 stderr，stdout 不输出 OK 行（旧契约）。
	if result.Files == 0 {
		return nil
	}

	if opts.JSON {
		err = toolkit.WriteJSON(os.Stdout, result.Findings)
	} else {
		err = toolkit.WriteText(os.Stdout, result.Findings)
	}
	if err != nil {
		return err
	}
	if code := toolkit.ExitCode(result.Findings, nil); code != toolkit.ExitOK {
		return exitCodeError{code: code}
	}
	return nil
}
