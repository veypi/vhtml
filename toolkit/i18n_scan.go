package toolkit

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	stdfs "io/fs"
	"path"
	"regexp"
	"slices"
	"strings"
	"syscall"
)

func isNotExist(err error) bool {
	return errors.Is(err, stdfs.ErrNotExist) || errors.Is(err, syscall.ENOENT)
}

func sortStrings(values []string) {
	slices.Sort(values)
}

// I18nScan 扫描代码中的 $t key，与翻译文件对比，把报告写到 out，并回写翻译文件
// （排序 + 补齐配置中的语言；AutoRemove 时额外删除未引用与值为空的 key）。
//
// 与旧 CLI 行为一致：即使没有 AutoRemove 也会重写 langs.json（排序规范化）。
// DryRun 时只报告、不写回任何文件（报告里会明确标注 dry-run）。
func I18nScan(ctx context.Context, fsys FileSystem, opts I18nOptions, out io.Writer) error {
	o := opts.withDefaults()
	if out == nil {
		out = io.Discard
	}

	// 加载现有翻译
	translations, err := LoadTranslations(ctx, fsys, o.Output)
	if err != nil {
		return err
	}

	// 扫描代码中的 keys
	foundKeys, err := scanFiles(ctx, fsys, o)
	if err != nil {
		return err
	}

	// 获取所有已存在的 keys（基于默认语言）
	existingKeys := getAllKeys(translations, o.DefaultLanguage)

	// 分析差异：代码中有但 translations 中没有的 key
	missingKeys := findMissingKeys(foundKeys, existingKeys)
	unusedKeys := findUnusedKeys(foundKeys, existingKeys)

	// 获取值为空的 keys（在 foundKeys 范围内）
	emptyKeys := make(map[string]map[string]bool)
	for _, lang := range o.Languages {
		emptyKeys[lang] = getEmptyKeysInFoundKeys(translations, lang, foundKeys)
	}

	if o.AutoRemove {
		// 自动清理：删除未使用的 key
		if len(unusedKeys) > 0 {
			for _, key := range unusedKeys {
				for _, lang := range o.Languages {
					delete(translations[lang], key)
				}
			}
		}

		// 自动清理：删除值为空的 key
		for _, lang := range o.Languages {
			for key := range emptyKeys[lang] {
				delete(translations[lang], key)
			}
		}

		// 自动清理：删除代码中不存在的 key（即不在 foundKeys 中）
		for _, lang := range o.Languages {
			if items, ok := translations[lang]; ok {
				for key := range items {
					if strings.HasPrefix(key, "_") {
						continue // 内置保留键（_ 前缀）永不自动删除
					}
					if !foundKeys[key] && !isParentKeyUsed(key, foundKeys) {
						delete(items, key)
					}
				}
			}
		}

		// 清理后重新计算已存在的 keys 和缺失的 keys
		existingKeys = getAllKeys(translations, o.DefaultLanguage)
		missingKeys = findMissingKeys(foundKeys, existingKeys)
	}

	// 输出统计信息
	printStatsTable(out, foundKeys, translations, o)

	// 输出内置保留键统计
	reservedCount := 0
	if items, ok := translations[o.DefaultLanguage]; ok {
		for key := range items {
			if strings.HasPrefix(key, "_") {
				reservedCount++
			}
		}
	}
	if reservedCount > 0 {
		fmt.Fprintf(out, "🔒 内置保留键（_ 前缀，不参与删除/缺失/未引用检查）: %d 个\n", reservedCount)
	}

	// 输出未引用的 key 列表
	if len(unusedKeys) > 0 {
		if o.AutoRemove {
			if o.DryRun {
				fmt.Fprintf(out, "\n🗑️  dry-run：将删除 %d 个未引用的 key（未写回）\n", len(unusedKeys))
			} else {
				fmt.Fprintf(out, "\n🗑️  已自动删除 %d 个未引用的 key\n", len(unusedKeys))
			}
		} else {
			fmt.Fprintf(out, "\n⚠️  发现 %d 个未引用的 key（使用 --autoremove 自动删除）\n", len(unusedKeys))
			limit := 10
			if o.Verbose {
				limit = len(unusedKeys)
			}
			for i, key := range unusedKeys {
				if i >= limit {
					fmt.Fprintf(out, "  ... 还有 %d 个\n", len(unusedKeys)-limit)
					break
				}
				fmt.Fprintf(out, "  - %s\n", key)
			}
		}
	}

	// 输出值为空的 key 列表
	hasEmpty := false
	for _, lang := range o.Languages {
		if len(emptyKeys[lang]) > 0 {
			hasEmpty = true
			break
		}
	}
	if hasEmpty {
		if o.AutoRemove {
			if o.DryRun {
				fmt.Fprintln(out, "\n🗑️  dry-run：将删除值为空的 key（未写回）")
			} else {
				fmt.Fprintln(out, "\n🗑️  已自动删除值为空的 key")
			}
		} else {
			fmt.Fprintf(out, "\n⚠️  发现值为空的 key（使用 --autoremove 自动删除）\n")
			for _, lang := range o.Languages {
				if len(emptyKeys[lang]) > 0 {
					fmt.Fprintf(out, "  [%s]:\n", lang)
					for key := range emptyKeys[lang] {
						fmt.Fprintf(out, "    - %s\n", key)
					}
				}
			}
		}
	}

	// 收集各语言缺失的 key（包括默认语言）
	langMissing := make(map[string][]string)
	for _, lang := range o.Languages {
		for key := range foundKeys {
			if _, exists := translations[lang][key]; !exists {
				langMissing[lang] = append(langMissing[lang], key)
			}
		}
	}

	// 输出缺失的 key 或 add 指令
	if len(missingKeys) > 0 {
		fmt.Fprintf(out, "\n缺失 %d 个 key\n", len(missingKeys))
		limit := 10
		if o.Verbose {
			limit = len(missingKeys)
		}
		for i, key := range missingKeys {
			if i >= limit {
				fmt.Fprintf(out, "  ... 还有 %d 个\n", len(missingKeys)-limit)
				break
			}
			fmt.Fprintf(out, "  - %s\n", key)
		}
		fmt.Fprintln(out)
		printAddCommand(out, missingKeys, translations, o)
	}

	// 报告各语言单独缺失的情况（默认语言已包含在 missingKeys 中）
	hasLangMissing := false
	for _, lang := range o.Languages {
		if lang == o.DefaultLanguage {
			continue
		}
		if len(langMissing[lang]) > 0 {
			hasLangMissing = true
			fmt.Fprintf(out, "\n⚠️  [%s] 缺失 %d 个 key\n", lang, len(langMissing[lang]))
			limit := 10
			if o.Verbose {
				limit = len(langMissing[lang])
			}
			for i, key := range langMissing[lang] {
				if i >= limit {
					fmt.Fprintf(out, "  ... 还有 %d 个\n", len(langMissing[lang])-limit)
					break
				}
				fmt.Fprintf(out, "  - %s\n", key)
			}
		}
	}

	// 如果有语言缺失，输出 add 命令
	if len(missingKeys) == 0 && hasLangMissing {
		fmt.Fprintln(out)
		// 合并所有语言缺失的 key
		allMissing := make(map[string]bool)
		for _, lang := range o.Languages {
			for _, key := range langMissing[lang] {
				allMissing[key] = true
			}
		}
		var mergedMissing []string
		for key := range allMissing {
			mergedMissing = append(mergedMissing, key)
		}
		printAddCommand(out, mergedMissing, translations, o)
	}

	if len(missingKeys) == 0 && !hasLangMissing {
		fmt.Fprintln(out, "\n✅ 所有语言翻译完整")
	}

	if o.DryRun {
		fmt.Fprintf(out, "\n🧪 dry-run：未写回 %s\n", o.Output)
		return nil
	}

	// 确保所有语言都存在
	for _, lang := range o.Languages {
		if _, ok := translations[lang]; !ok {
			translations[lang] = make(map[string]interface{})
		}
	}

	// 保存文件（自动排序）
	if err := SaveTranslations(ctx, fsys, o.Output, translations, o.Indent, o.SortKeys, o.DefaultLanguage); err != nil {
		return fmt.Errorf("保存翻译文件失败: %w", err)
	}

	return nil
}

// printStatsTable 输出统计表格
// totalKeys: 代码中扫描到的所有 key（作为总数基准）
func printStatsTable(out io.Writer, totalKeys map[string]bool, translations map[string]map[string]interface{}, o I18nOptions) {
	total := len(totalKeys)

	fmt.Fprintln(out, "┌──────────┬────────┬────────┬──────────┐")
	fmt.Fprintln(out, "│ Language │ Total  │ Done   │ Coverage │")
	fmt.Fprintln(out, "├──────────┼────────┼────────┼──────────┤")
	for _, lang := range o.Languages {
		items, ok := translations[lang]
		done := 0
		if ok && total > 0 {
			for key := range totalKeys {
				if value, exists := items[key]; exists {
					// 复数形式（{one, other}）也算已翻译——与 isEmptyValue 同一口径
					if !isEmptyValue(value) {
						done++
					}
				}
			}
		}
		coverage := float64(0)
		if total > 0 {
			coverage = float64(done) / float64(total) * 100
		}
		fmt.Fprintf(out, "│ %-8s │ %-6d │ %-6d │ %6.1f%%  │\n",
			lang, total, done, coverage)
	}
	fmt.Fprintln(out, "└──────────┴────────┴────────┴──────────┘")
}

// printAddCommand 输出建议执行的 add 命令
func printAddCommand(out io.Writer, missingKeys []string, translations map[string]map[string]interface{}, o I18nOptions) {
	// 判断每种语言的缺失情况
	langMissing := make(map[string][]string)
	for _, lang := range o.Languages {
		for _, key := range missingKeys {
			if _, exists := translations[lang][key]; !exists {
				langMissing[lang] = append(langMissing[lang], key)
			}
		}
	}

	// 确定需要包含哪些语言
	// 如果只有英文缺失，只输出英文；如果都缺失，输出所有语言
	langsToInclude := []string{}
	for _, lang := range o.Languages {
		if len(langMissing[lang]) > 0 {
			langsToInclude = append(langsToInclude, lang)
		}
	}

	if len(langsToInclude) == 0 {
		return
	}

	// 构建 JSON：一级 key 是语言，二级 key 是翻译项，值为 ""
	data := make(map[string]map[string]string)
	for _, lang := range langsToInclude {
		data[lang] = make(map[string]string)
		for _, key := range missingKeys {
			if _, exists := translations[lang][key]; !exists {
				data[lang][key] = ""
			}
		}
	}

	jsonBytes, err := json.Marshal(data)
	if err != nil {
		return
	}
	fmt.Fprintf(out, "添加请执行: vhtml i18n add -json '%s'\n", string(jsonBytes))
	fmt.Fprintln(out, "\n⚠️  注意：上述命令中的 \"\" 为占位符，请替换为实际翻译内容后再执行。")
}

// scanFiles 扫描入口下的文件，收集 $t key（_ 前缀保留键不参与扫描）。
func scanFiles(ctx context.Context, fsys FileSystem, o I18nOptions) (map[string]bool, error) {
	keys := make(map[string]bool)

	re, err := regexp.Compile(o.Pattern)
	if err != nil {
		return nil, fmt.Errorf("编译正则表达式失败: %w", err)
	}

	info, err := fsys.Stat(ctx, o.Entry)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		if err := scanOneFile(ctx, fsys, o, o.Entry, re, keys); err != nil {
			return nil, err
		}
		return keys, nil
	}

	var walk func(dir string) error
	walk = func(dir string) error {
		entries, err := fsys.ReadDir(ctx, dir)
		if err != nil {
			return err
		}
		slices.SortFunc(entries, func(a, b stdfs.DirEntry) int { return strings.Compare(a.Name(), b.Name()) })
		for _, entry := range entries {
			full := path.Join(dir, entry.Name())
			if entry.IsDir() {
				base := entry.Name()
				skip := false
				for _, exclude := range o.Exclude {
					if matched, _ := path.Match(exclude, base); matched {
						skip = true
						break
					}
					if exclude == base || strings.HasSuffix(full, exclude) {
						skip = true
						break
					}
				}
				if skip {
					continue
				}
				if err := walk(full); err != nil {
					return err
				}
				continue
			}
			if err := scanOneFile(ctx, fsys, o, full, re, keys); err != nil {
				return err
			}
		}
		return nil
	}
	if err := walk(o.Entry); err != nil {
		return nil, err
	}
	return keys, nil
}

func scanOneFile(ctx context.Context, fsys FileSystem, o I18nOptions, full string, re *regexp.Regexp, keys map[string]bool) error {
	base := path.Base(full)
	matched := false
	ext := path.Ext(full)
	for _, include := range o.Include {
		if strings.HasPrefix(include, "**/*") {
			if ext != "" && strings.HasSuffix(include, ext) {
				matched = true
				break
			}
		}
		if matched, _ = path.Match(include, base); matched {
			break
		}
	}
	if !matched {
		return nil
	}

	content, err := fsys.ReadFile(ctx, full)
	if err != nil {
		return err
	}

	for _, match := range re.FindAllSubmatch(content, -1) {
		if len(match) > 1 {
			key := string(match[1])
			if strings.HasPrefix(key, "_") {
				continue // 内置保留键（_ 前缀）：由 langs.json 手动维护，不参与扫描
			}
			keys[key] = true
		}
	}
	return nil
}

// getAllKeys 获取所有已存在的 keys
func getAllKeys(translations map[string]map[string]interface{}, lang string) map[string]bool {
	keys := make(map[string]bool)
	if items, ok := translations[lang]; ok {
		for key := range items {
			keys[key] = true
		}
	}
	return keys
}

// getEmptyKeysInFoundKeys 获取在 foundKeys 范围内值为空的 keys
func getEmptyKeysInFoundKeys(translations map[string]map[string]interface{}, lang string, foundKeys map[string]bool) map[string]bool {
	emptyKeys := make(map[string]bool)
	if items, ok := translations[lang]; ok {
		for key, value := range items {
			if foundKeys[key] && isEmptyValue(value) {
				emptyKeys[key] = true
			}
		}
	}
	return emptyKeys
}

// isEmptyValue 检查值是否为空
func isEmptyValue(v interface{}) bool {
	if v == nil {
		return true
	}
	if s, ok := v.(string); ok {
		return s == ""
	}
	if obj, ok := v.(map[string]interface{}); ok {
		if isPluralObject(obj) {
			if other, has := obj["other"]; has {
				return isEmptyValue(other)
			}
			if one, has := obj["one"]; has {
				return isEmptyValue(one)
			}
			return true
		}
	}
	return false
}

// isPluralObject 检查是否为复数格式对象
func isPluralObject(obj map[string]interface{}) bool {
	pluralKeys := []string{"zero", "one", "other"}
	for _, k := range pluralKeys {
		if _, ok := obj[k]; ok {
			return true
		}
	}
	return false
}

// findMissingKeys 找到缺失的 keys
func findMissingKeys(found, existing map[string]bool) []string {
	var missing []string
	for key := range found {
		if !existing[key] {
			missing = append(missing, key)
		}
	}
	return missing
}

// findUnusedKeys 找到未使用的 keys
func findUnusedKeys(found, existing map[string]bool) []string {
	var unused []string
	for key := range existing {
		if strings.HasPrefix(key, "_") {
			continue // 内置保留键不参与未引用检查
		}
		if !found[key] {
			if isParentKeyUsed(key, found) {
				continue
			}
			unused = append(unused, key)
		}
	}
	return unused
}

// isParentKeyUsed 检查 key 的父键是否被使用
func isParentKeyUsed(key string, found map[string]bool) bool {
	parts := strings.Split(key, ".")
	for i := len(parts) - 1; i > 0; i-- {
		parentKey := strings.Join(parts[:i], ".")
		if found[parentKey] {
			return true
		}
	}
	return false
}
