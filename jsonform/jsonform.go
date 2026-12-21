// Package jsonform compiles JSON Schema 2020-12 object schemas and applies
// the small amount of runtime behavior needed by configuration forms.
package jsonform

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/santhosh-tekuri/jsonschema/v6/kind"
)

const (
	// Dialect is the only JSON Schema dialect accepted by Compile.
	Dialect = "https://json-schema.org/draft/2020-12/schema"
	rootURL = "https://jsonform.local/schema.json"
)

// Schema is a self-contained JSON Schema 2020-12 object schema.
type Schema map[string]any

// ParseOptions controls form value processing.
type ParseOptions struct {
	// MaterializeDefaults fills absent properties from their default annotations.
	MaterializeDefaults bool `json:"materialize_defaults"`
}

// Form is an immutable compiled form. It is safe for concurrent validation.
type Form struct {
	schema   Schema
	compiled *jsonschema.Schema
}

// ErrorItem identifies one validation failure without echoing the input value.
type ErrorItem struct {
	Path string `json:"path"`
	Code string `json:"code"`
}

// ErrorList is returned when form validation fails.
type ErrorList struct {
	Items []ErrorItem `json:"errors"`
}

func (e *ErrorList) Error() string {
	if e == nil || len(e.Items) == 0 {
		return "jsonform: validation failed"
	}
	parts := make([]string, 0, len(e.Items))
	for _, item := range e.Items {
		parts = append(parts, item.Path+" "+item.Code)
	}
	return "jsonform: validation failed: " + strings.Join(parts, ", ")
}

// Compile validates and compiles a self-contained JSON Schema 2020-12 object
// schema. External references are rejected; local references remain available.
func Compile(schema Schema) (*Form, error) {
	if schema == nil {
		return nil, errors.New("jsonform: schema is required")
	}
	cloned, err := cloneJSON(schema)
	if err != nil {
		return nil, fmt.Errorf("jsonform: encode schema: %w", err)
	}
	root, ok := cloned.(map[string]any)
	if !ok || root["type"] != "object" {
		return nil, errors.New("jsonform: root schema type must be object")
	}
	if dialect, exists := root["$schema"]; exists && dialect != Dialect {
		return nil, fmt.Errorf("jsonform: schema dialect must be %s", Dialect)
	}
	root["$schema"] = Dialect

	compiler := jsonschema.NewCompiler()
	compiler.DefaultDraft(jsonschema.Draft2020)
	compiler.AssertFormat()
	compiler.UseLoader(denyLoader{})
	if err := compiler.AddResource(rootURL, root); err != nil {
		return nil, fmt.Errorf("jsonform: add schema: %w", err)
	}
	compiled, err := compiler.Compile(rootURL)
	if err != nil {
		return nil, fmt.Errorf("jsonform: compile schema: %w", err)
	}
	return &Form{schema: Schema(root), compiled: compiled}, nil
}

// Validate validates value without applying defaults or changing it.
func (f *Form) Validate(value map[string]any) error {
	if f == nil || f.compiled == nil {
		return errors.New("jsonform: form is not compiled")
	}
	if value == nil {
		return &ErrorList{Items: []ErrorItem{{Path: "", Code: "type"}}}
	}
	if err := f.compiled.Validate(value); err != nil {
		var validationErr *jsonschema.ValidationError
		if errors.As(err, &validationErr) {
			return validationErrors(validationErr)
		}
		return fmt.Errorf("jsonform: validate: %w", err)
	}
	return nil
}

// Parse deep-copies value, optionally materializes defaults and validates the
// result. JSON numbers in the returned object are json.Number values.
func (f *Form) Parse(value map[string]any, opts ParseOptions) (map[string]any, error) {
	if f == nil || f.compiled == nil {
		return nil, errors.New("jsonform: form is not compiled")
	}
	cloned, err := cloneJSON(value)
	if err != nil {
		return nil, fmt.Errorf("jsonform: encode value: %w", err)
	}
	obj, ok := cloned.(map[string]any)
	if !ok {
		return nil, &ErrorList{Items: []ErrorItem{{Path: "", Code: "type"}}}
	}
	if opts.MaterializeDefaults {
		if err := applyDefaults(obj, f.schema); err != nil {
			return nil, fmt.Errorf("jsonform: materialize defaults: %w", err)
		}
	}
	if err := f.Validate(obj); err != nil {
		return nil, err
	}
	return obj, nil
}

type denyLoader struct{}

func (denyLoader) Load(url string) (any, error) {
	return nil, fmt.Errorf("jsonform: external schema reference denied: %s", url)
}

func cloneJSON(value any) (any, error) {
	data, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	return jsonschema.UnmarshalJSON(bytes.NewReader(data))
}

func applyDefaults(obj map[string]any, schema map[string]any) error {
	properties, ok := schema["properties"].(map[string]any)
	if !ok {
		return nil
	}
	for name, rawProperty := range properties {
		property, ok := rawProperty.(map[string]any)
		if !ok {
			continue
		}
		current, exists := obj[name]
		if !exists {
			if value, hasDefault := property["default"]; hasDefault {
				cloned, err := cloneJSON(value)
				if err != nil {
					return err
				}
				obj[name] = cloned
				current = cloned
				exists = true
			}
		}
		if !exists {
			continue
		}
		if child, ok := current.(map[string]any); ok {
			if err := applyDefaults(child, property); err != nil {
				return err
			}
		}
	}
	return nil
}

func validationErrors(root *jsonschema.ValidationError) *ErrorList {
	out := &ErrorList{}
	collectErrors(root, out)
	sort.Slice(out.Items, func(i, j int) bool {
		if out.Items[i].Path == out.Items[j].Path {
			return out.Items[i].Code < out.Items[j].Code
		}
		return out.Items[i].Path < out.Items[j].Path
	})
	out.Items = dedupeErrors(out.Items)
	return out
}

func collectErrors(source *jsonschema.ValidationError, out *ErrorList) {
	if len(source.Causes) > 0 {
		for _, cause := range source.Causes {
			collectErrors(cause, out)
		}
		return
	}
	code := "invalid"
	if path := source.ErrorKind.KeywordPath(); len(path) > 0 {
		code = path[len(path)-1]
	}
	switch source.ErrorKind.(type) {
	case *kind.FalseSchema:
		code = "falseSchema"
	case *kind.Not:
		code = "not"
	}
	base := "/" + pointer(source.InstanceLocation)
	if base == "/" {
		base = ""
	}
	switch failure := source.ErrorKind.(type) {
	case *kind.Required:
		for _, name := range failure.Missing {
			out.Items = append(out.Items, ErrorItem{Path: base + "/" + escapePointer(name), Code: code})
		}
	case *kind.AdditionalProperties:
		for _, name := range failure.Properties {
			out.Items = append(out.Items, ErrorItem{Path: base + "/" + escapePointer(name), Code: code})
		}
	default:
		out.Items = append(out.Items, ErrorItem{Path: base, Code: code})
	}
}

func dedupeErrors(items []ErrorItem) []ErrorItem {
	if len(items) == 0 {
		return nil
	}
	out := items[:1]
	for _, item := range items[1:] {
		last := out[len(out)-1]
		if item.Path != last.Path || item.Code != last.Code {
			out = append(out, item)
		}
	}
	return out
}

func pointer(tokens []string) string {
	parts := make([]string, len(tokens))
	for i, token := range tokens {
		parts[i] = escapePointer(token)
	}
	return strings.Join(parts, "/")
}

func escapePointer(value string) string {
	value = strings.ReplaceAll(value, "~", "~0")
	return strings.ReplaceAll(value, "/", "~1")
}
