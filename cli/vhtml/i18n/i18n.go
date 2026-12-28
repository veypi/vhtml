//
// i18n.go
// Copyright (C) 2026 veypi <i@veypi.com>
// Distributed under terms of the MIT license.
//

// Package i18n 提供 vhtml CLI 的国际化管理子命令（scan/add）。
//
// 逻辑本体在 github.com/veypi/vhtml/toolkit（纯函数 + FileSystem 抽象 + io.Writer 输出）；
// 本包只负责 flag 解析、配置装配与进程文件系统适配（toolkit.OSFS）。
package i18n

import (
	"path/filepath"

	"github.com/veypi/vhtml/toolkit"
	"github.com/veypi/vigo/flags"
)

// Config i18n 配置，对应 vhtml.config.json 的 i18n 段。
// 字段经 flags.AutoRegister 注册为命令行参数（env 为字段名大写）。
// 扫描入口不复用独立配置：直接使用全局 -ui（见 Register 注入）。
type Config struct {
	Languages       []string `json:"languages" desc:"支持的语言列表，逗号分隔"`
	DefaultLanguage string   `json:"defaultLanguage" desc:"默认语言，作为翻译的基准语言"`
	Output          string   `json:"output" desc:"输出文件路径，翻译文件的保存位置（默认 {ui}/langs.json）"`
	Include         []string `json:"include" desc:"包含的文件模式，支持 glob 语法"`
	Exclude         []string `json:"exclude" desc:"排除的文件模式，支持 glob 语法"`
	Pattern         string   `json:"pattern" desc:"匹配翻译 key 的正则表达式"`
	Indent          int      `json:"indent" desc:"JSON 缩进空格数"`
	SortKeys        bool     `json:"sortKeys" desc:"是否对 key 进行排序"`
}

// DefaultConfig 返回内置默认配置。
func DefaultConfig() Config {
	return Config{
		Languages:       []string{"zh-CN", "en-US"},
		DefaultLanguage: "zh-CN",
		Include:         []string{"**/*.html", "**/*.js"},
		Exclude:         []string{"node_modules/**", "dist/**", ".git/**"},
		Pattern:         `\$t\(['"]([^'"]+)['"]`,
		Indent:          2,
		SortKeys:        true,
	}
}

// cfg 当前生效的配置，uiDir 全局 -ui 值（扫描入口），由 Register 注入。
var (
	cfg   *Config
	uiDir *string
)

// Register 把 scan/add 子命令注册到 parent（`vhtml i18n`）下。
// ui 为全局 -ui 配置指针：子命令经 flags 继承机制直接复用，无需重复注册。
func Register(parent *flags.Flags, c *Config, ui *string) {
	cfg = c
	uiDir = ui

	cmdScan := parent.SubCommand("scan", "扫描代码中的 i18n key，自动排序、清理并报告缺失")
	cmdScan.AutoRegister(c, &scanOpts)
	cmdScan.Command = runScan

	cmdAdd := parent.SubCommand("add", "添加翻译 key，接收 JSON 格式数据（管道/-json/位置参数）")
	cmdAdd.AllowArgs()
	cmdAdd.AutoRegister(c, &addOpts)
	cmdAdd.Command = func() error { return runAdd(cmdAdd) }
}

// runtimeConfig 由 flag 参数解析出的运行时配置。
type runtimeConfig struct {
	Entry           string
	Output          string
	Languages       []string
	DefaultLanguage string
	Scan            ScanConfig
	Format          FormatConfig
}

// ScanConfig 扫描配置
type ScanConfig struct {
	Include []string
	Exclude []string
	Pattern string
}

// FormatConfig 格式化配置
type FormatConfig struct {
	Indent        int
	SortKeys      bool
	TrailingComma bool
}

// GetConfig 从当前配置获取运行时配置
func GetConfig() *runtimeConfig {
	// 扫描入口直接使用全局 -ui
	entry := "./ui"
	if uiDir != nil && *uiDir != "" {
		entry = *uiDir
	}
	// 输出路径缺省跟随入口目录
	output := cfg.Output
	if output == "" {
		output = filepath.Join(entry, "langs.json")
	}

	return &runtimeConfig{
		Entry:           entry,
		Output:          output,
		Languages:       cfg.Languages,
		DefaultLanguage: cfg.DefaultLanguage,
		Scan: ScanConfig{
			Include: cfg.Include,
			Exclude: cfg.Exclude,
			Pattern: cfg.Pattern,
		},
		Format: FormatConfig{
			Indent:        cfg.Indent,
			SortKeys:      cfg.SortKeys,
			TrailingComma: false,
		},
	}
}

// toolkitOptions 把当前 flag 配置映射成 toolkit.I18nOptions。
func toolkitOptions(verbose, autoRemove, dryRun bool) toolkit.I18nOptions {
	c := GetConfig()
	return toolkit.I18nOptions{
		Entry:           c.Entry,
		Output:          c.Output,
		Languages:       c.Languages,
		DefaultLanguage: c.DefaultLanguage,
		Include:         c.Scan.Include,
		Exclude:         c.Scan.Exclude,
		Pattern:         c.Scan.Pattern,
		Indent:          c.Format.Indent,
		SortKeys:        c.Format.SortKeys,
		Verbose:         verbose,
		AutoRemove:      autoRemove,
		DryRun:          dryRun,
	}
}
