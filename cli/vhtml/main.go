//
// main.go
// Copyright (C) 2024 veypi <i@veypi.com>
// 2025-11-17 13:55:38
// Distributed under terms of the MIT license.
//

package main

import (
	"errors"
	"flag"
	"os"

	"github.com/veypi/vhtml/cli/vhtml/i18n"
	"github.com/veypi/vigo/flags"
	"github.com/veypi/vigo/logv"
)

var version = "v0.14.1" // 与 package.json version 保持同步

func main() {
	cfg := &Config{I18n: i18n.DefaultConfig()}
	cmd := flags.New("vhtml", "vhtml 命令行工具：零构建前端开发服务器 + i18n 管理\nversion: "+version)
	cmd.AutoRegister(cfg)
	cmd.ConfigFile(configFile)
	cmd.Command = func() error { return serve(cfg) }

	cmdServe := cmd.SubCommand("serve", "启动开发服务器（默认命令）：静态服务 ./ui + API 代理 + live reload")
	cmdServe.Command = func() error { return serve(cfg) }

	i18n.Register(cmd.SubCommand("i18n", "国际化（i18n）管理"), &cfg.I18n, &cfg.UI)

	cmdInit := cmd.SubCommand("init", "在当前或指定目录创建 vhtml 项目骨架").AllowArgs()
	cmdInit.Command = func() error {
		dir := cmdInit.Arg(0)
		if dir == "" {
			dir = "."
		}
		return runInit(dir)
	}

	cmdCheck := cmd.SubCommand("check", "静态检查模板：表达式语法 / 指令拼写 / vslot 配对 / 标签结构（内嵌 goja 运行编译核，无需 node）").AllowArgs()
	checkCfg := &checkOpts{}
	cmdCheck.AutoRegister(checkCfg)
	cmdCheck.Command = func() error { return runCheck(cmdCheck, checkCfg) }

	if err := cmd.Parse(); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return
		}
		logv.Error().Msg(err.Error())
		os.Exit(2)
	}
	if err := cmd.Run(); err != nil {
		var ec exitCodeError
		if errors.As(err, &ec) {
			os.Exit(ec.code)
		}
		logv.Warn().Msg(err.Error())
		os.Exit(1)
	}
}
