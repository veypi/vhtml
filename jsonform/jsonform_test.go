package jsonform

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"strings"
	"testing"
)

type goldenCase struct {
	Name     string         `json:"name"`
	Schema   Schema         `json:"schema"`
	Input    map[string]any `json:"input"`
	Options  ParseOptions   `json:"options"`
	Expected map[string]any `json:"expected"`
	Errors   []ErrorItem    `json:"errors"`
}

func TestGoldenCases(t *testing.T) {
	data, err := os.ReadFile("../testdata/jsonform/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	var cases []goldenCase
	if err := decoder.Decode(&cases); err != nil {
		t.Fatal(err)
	}
	for _, tc := range cases {
		t.Run(tc.Name, func(t *testing.T) {
			form, err := Compile(tc.Schema)
			if err != nil {
				t.Fatalf("compile: %v", err)
			}
			actual, err := form.Parse(tc.Input, tc.Options)
			if len(tc.Errors) > 0 {
				var list *ErrorList
				if !errors.As(err, &list) {
					t.Fatalf("expected ErrorList, got %T: %v", err, err)
				}
				if !reflect.DeepEqual(list.Items, tc.Errors) {
					t.Fatalf("errors: got %#v, want %#v", list.Items, tc.Errors)
				}
				return
			}
			if err != nil {
				t.Fatalf("parse: %v", err)
			}
			if !reflect.DeepEqual(actual, tc.Expected) {
				actualJSON, _ := json.Marshal(actual)
				expectedJSON, _ := json.Marshal(tc.Expected)
				t.Fatalf("value: got %s, want %s", actualJSON, expectedJSON)
			}
		})
	}
}

func TestParseDoesNotMutateInput(t *testing.T) {
	form, err := Compile(Schema{
		"type": "object",
		"properties": map[string]any{
			"enabled": map[string]any{"type": "boolean", "default": false},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	input := map[string]any{}
	actual, err := form.Parse(input, ParseOptions{MaterializeDefaults: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, exists := input["enabled"]; exists {
		t.Fatal("Parse mutated its input")
	}
	if actual["enabled"] != false {
		t.Fatalf("explicit false default was not preserved: %#v", actual)
	}
}

func TestValidateDoesNotMaterializeDefaults(t *testing.T) {
	form, err := Compile(Schema{
		"type": "object",
		"properties": map[string]any{
			"name": map[string]any{"type": "string", "default": "demo"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	value := map[string]any{}
	if err := form.Validate(value); err != nil {
		t.Fatal(err)
	}
	if len(value) != 0 {
		t.Fatalf("Validate changed input: %#v", value)
	}
	var list *ErrorList
	if err := form.Validate(nil); !errors.As(err, &list) || len(list.Items) != 1 || list.Items[0].Code != "type" {
		t.Fatalf("Validate(nil) should return a root type error, got %v", err)
	}
}

func TestCompileRejectsInvalidRoots(t *testing.T) {
	tests := []struct {
		name   string
		schema Schema
		want   string
	}{
		{name: "missing", schema: nil, want: "schema is required"},
		{name: "not object", schema: Schema{"type": "string"}, want: "root schema type must be object"},
		{name: "other dialect", schema: Schema{"$schema": "https://json-schema.org/draft-07/schema", "type": "object"}, want: "schema dialect must be"},
		{name: "invalid keyword", schema: Schema{"type": "object", "required": "name"}, want: "compile schema"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Compile(tc.schema)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want substring %q", err, tc.want)
			}
		})
	}
}

func TestCompileDeniesExternalReferences(t *testing.T) {
	_, err := Compile(Schema{
		"type": "object",
		"properties": map[string]any{
			"remote": map[string]any{"$ref": "https://example.com/schema.json"},
		},
	})
	if err == nil || !strings.Contains(err.Error(), "external schema reference denied") {
		t.Fatalf("expected denied external reference, got %v", err)
	}
}

func TestCompileAllowsLocalReferences(t *testing.T) {
	form, err := Compile(Schema{
		"type": "object",
		"$defs": map[string]any{
			"name": map[string]any{"type": "string"},
		},
		"properties": map[string]any{
			"name": map[string]any{"$ref": "#/$defs/name"},
		},
		"required": []any{"name"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := form.Validate(map[string]any{}); err == nil {
		t.Fatal("expected local reference and required validation to run")
	}
}

func TestFormatAssertion(t *testing.T) {
	form, err := Compile(Schema{
		"type": "object",
		"properties": map[string]any{
			"endpoint": map[string]any{"type": "string", "format": "uri"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := form.Validate(map[string]any{"endpoint": "not a URI"}); err == nil {
		t.Fatal("expected URI format assertion")
	}
	if err := form.Validate(map[string]any{"endpoint": "https://example.com/hook"}); err != nil {
		t.Fatalf("valid URI rejected: %v", err)
	}
}

func TestErrorsDoNotEchoSensitiveValues(t *testing.T) {
	form, err := Compile(Schema{
		"type": "object",
		"properties": map[string]any{
			"token": map[string]any{"type": "string", "writeOnly": true},
		},
		"required": []any{"token"},
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = form.Parse(map[string]any{"token": 12345}, ParseOptions{})
	if err == nil || strings.Contains(err.Error(), "12345") {
		t.Fatalf("error echoed sensitive input: %v", err)
	}
}
