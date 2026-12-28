//
// scan.go
// Copyright (C) 2026 veypi <i@veypi.com>
// Distributed under terms of the MIT license.
//

package i18n

import (
	"context"
	"os"

	"github.com/veypi/vhtml/toolkit"
)

var scanOpts = struct {
	Verbose    bool `json:"verbose" desc:"显示所有结果，不省略"`
	AutoRemove bool `json:"autoremove" desc:"自动删除未引用和值为空的 key"`
	DryRun     bool `json:"dry-run" desc:"只报告，不写回 langs.json（只读审计）"`
}{
	Verbose:    false,
	AutoRemove: false,
	DryRun:     false,
}

// runScan 委托给 toolkit（扫描逻辑、报告与 langs.json 写回都在 toolkit 内）。
func runScan() error {
	return toolkit.I18nScan(context.Background(), toolkit.OSFS{},
		toolkitOptions(scanOpts.Verbose, scanOpts.AutoRemove, scanOpts.DryRun), os.Stdout)
}
