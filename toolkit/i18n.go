package toolkit

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"path"
	"strings"
)

// I18nOptions 是 i18n scan/add 的显式配置。CLI flag 层与 vsh 命令层各自映射到
// 本结构，库内不持有任何包级可变状态（多会话/多租户并发安全）。
type I18nOptions struct {
	// Entry 扫描入口目录（默认 "ui"）。
	Entry string
	// Output 翻译文件路径（默认 {Entry}/langs.json）。
	Output string
	// Languages 支持的语言（默认 zh-CN / en-US）。
	Languages []string
	// DefaultLanguage 基准语言（默认 zh-CN），排序时排第一。
	DefaultLanguage string
	// Include 扫描包含的文件模式（默认 **/*.html、**/*.js）。
	Include []string
	// Exclude 排除的目录模式（默认 node_modules/**、dist/**、.git/**）。
	Exclude []string
	// Pattern 匹配翻译 key 的正则（默认 $t('key') / $t("key")）。
	Pattern string
	// Indent langs.json 缩进空格数（默认 2）。
	Indent int
	// SortKeys 是否按 key 排序输出（CLI 默认开启）。
	SortKeys bool
	// Verbose scan 列出全部结果，不截断到 10 条。
	Verbose bool
	// AutoRemove scan 自动删除未引用与值为空的 key（_ 前缀保留键永不删除）。
	AutoRemove bool
	// DryRun scan 只报告，不写回翻译文件（云端技能包等只读场景的审计用）。
	DryRun bool
}

// DefaultI18nOptions 返回内置默认配置（等价于 CLI 的 DefaultConfig）。
func DefaultI18nOptions() I18nOptions {
	return I18nOptions{
		Entry:           "ui",
		Languages:       []string{"zh-CN", "en-US"},
		DefaultLanguage: "zh-CN",
		Include:         []string{"**/*.html", "**/*.js"},
		Exclude:         []string{"node_modules/**", "dist/**", ".git/**"},
		Pattern:         `\$t\(['"]([^'"]+)['"]`,
		Indent:          2,
		SortKeys:        true,
	}
}

func (o I18nOptions) withDefaults() I18nOptions {
	def := DefaultI18nOptions()
	if o.Entry == "" {
		o.Entry = def.Entry
	}
	if o.Output == "" {
		o.Output = path.Join(o.Entry, "langs.json")
	}
	if len(o.Languages) == 0 {
		o.Languages = def.Languages
	}
	if o.DefaultLanguage == "" {
		o.DefaultLanguage = def.DefaultLanguage
	}
	if len(o.Include) == 0 {
		o.Include = def.Include
	}
	if len(o.Exclude) == 0 {
		o.Exclude = def.Exclude
	}
	if o.Pattern == "" {
		o.Pattern = def.Pattern
	}
	if o.Indent <= 0 {
		o.Indent = def.Indent
	}
	return o
}

// LoadTranslations 读取翻译文件；文件不存在视为空表。
func LoadTranslations(ctx context.Context, fsys FileSystem, outputPath string) (map[string]map[string]interface{}, error) {
	data, err := fsys.ReadFile(ctx, outputPath)
	if err != nil {
		if isNotExist(err) {
			return make(map[string]map[string]interface{}), nil
		}
		return nil, err
	}

	var translations map[string]map[string]interface{}
	if err := json.Unmarshal(data, &translations); err != nil {
		return nil, fmt.Errorf("解析翻译文件失败: %w", err)
	}
	return translations, nil
}

// SaveTranslations 按固定语言顺序（默认语言第一，其余字母序）序列化并写回，
// SortKeys 开启时同时对 key 排序。父目录不存在时自动创建。
func SaveTranslations(ctx context.Context, fsys FileSystem, outputPath string,
	translations map[string]map[string]interface{}, indent int, sortKeys bool, defaultLanguage string) error {
	if sortKeys {
		translations = sortTranslationKeysFlat(translations, defaultLanguage)
	}

	data, err := marshalTranslationsOrdered(translations, indent, defaultLanguage)
	if err != nil {
		return err
	}

	dir := path.Dir(outputPath)
	if dir != "" && dir != "." {
		if err := fsys.MkdirAll(ctx, dir, 0o755); err != nil {
			return err
		}
	}
	return fsys.WriteFile(ctx, outputPath, data, 0o644)
}

// I18nAdd 合并 input 到翻译文件，返回新增/更新的条数。
// 只写入已存在或配置中声明的语言（未知语言被忽略，与旧 CLI 行为一致）。
func I18nAdd(ctx context.Context, fsys FileSystem, opts I18nOptions,
	input map[string]map[string]interface{}, out io.Writer) (int, error) {
	o := opts.withDefaults()

	translations, err := LoadTranslations(ctx, fsys, o.Output)
	if err != nil {
		return 0, err
	}

	// 确保所有语言都存在
	for _, lang := range o.Languages {
		if _, ok := translations[lang]; !ok {
			translations[lang] = make(map[string]interface{})
		}
	}

	addedCount := 0
	for lang, items := range input {
		for key, value := range items {
			if _, ok := translations[lang]; ok {
				translations[lang][key] = value
				addedCount++
			}
		}
	}

	if err := SaveTranslations(ctx, fsys, o.Output, translations, o.Indent, o.SortKeys, o.DefaultLanguage); err != nil {
		return 0, fmt.Errorf("保存翻译文件失败: %w", err)
	}

	if out != nil {
		fmt.Fprintf(out, "✅ 已添加/更新 %d 条翻译\n", addedCount)
	}
	return addedCount, nil
}

// IsEmptyValue 判断翻译值是否为空（复数对象按 one/other 判定）。
func IsEmptyValue(v interface{}) bool {
	return isEmptyValue(v)
}

// marshalTranslationsOrdered 按固定语言顺序序列化 JSON，defaultLanguage 需要传入
func marshalTranslationsOrdered(translations map[string]map[string]interface{}, indent int, defaultLanguage string) ([]byte, error) {
	space := strings.Repeat(" ", indent)
	var b strings.Builder
	b.WriteString("{\n")

	// 构建有序语言列表：defaultLanguage 排第一，其余按字母序
	langs := make([]string, 0, len(translations))
	if _, ok := translations[defaultLanguage]; ok {
		langs = append(langs, defaultLanguage)
	}
	otherLangs := make([]string, 0, len(translations))
	for lang := range translations {
		if lang != defaultLanguage {
			otherLangs = append(otherLangs, lang)
		}
	}
	sortStrings(otherLangs)
	langs = append(langs, otherLangs...)

	for i, lang := range langs {
		items := translations[lang]
		keys := make([]string, 0, len(items))
		for k := range items {
			keys = append(keys, k)
		}
		sortStrings(keys)

		b.WriteString(space)
		b.WriteString(jsonString(lang))
		b.WriteString(": ")
		b.WriteString("{\n")
		for j, key := range keys {
			valueBytes, err := json.Marshal(items[key])
			if err != nil {
				return nil, err
			}
			b.WriteString(space)
			b.WriteString(space)
			b.WriteString(jsonString(key))
			b.WriteString(": ")
			b.Write(valueBytes)
			if j < len(keys)-1 {
				b.WriteString(",")
			}
			b.WriteString("\n")
		}
		b.WriteString(space)
		b.WriteString("}")
		if i < len(langs)-1 {
			b.WriteString(",")
		}
		b.WriteString("\n")
	}
	b.WriteString("}")
	return []byte(b.String()), nil
}

// jsonString 将字符串转义为 JSON 字符串
func jsonString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// sortTranslationKeysFlat 对扁平化翻译 key 进行排序，defaultLanguage 排在最前面
func sortTranslationKeysFlat(translations map[string]map[string]interface{}, defaultLanguage string) map[string]map[string]interface{} {
	sorted := make(map[string]map[string]interface{})
	if items, ok := translations[defaultLanguage]; ok {
		sorted[defaultLanguage] = sortKeysFlat(items)
	}
	for lang, items := range translations {
		if lang == defaultLanguage {
			continue
		}
		sorted[lang] = sortKeysFlat(items)
	}
	return sorted
}

func sortKeysFlat(data map[string]interface{}) map[string]interface{} {
	keys := make([]string, 0, len(data))
	for k := range data {
		keys = append(keys, k)
	}
	sortStrings(keys)
	sorted := make(map[string]interface{}, len(data))
	for _, k := range keys {
		sorted[k] = data[k]
	}
	return sorted
}
