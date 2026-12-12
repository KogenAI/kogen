package tools

import (
	"context"
	"testing"

	"github.com/KogenAI/kogen-loop/api"
)

func TestReadFileEmptyPath(t *testing.T) {
	root := t.TempDir()
	write(t, root, " ", "hello\n")
	tl := newTools(root, "read_file")
	cases := []struct {
		name  string
		args  map[string]any
		want  string
		kind  string
		class string
	}{
		{"empty", map[string]any{"path": ""}, "error: path is empty; give the path of a file to read", "", api.MalformedMissingArgument},
		{"empty with start line", map[string]any{"path": "", "start_line": int64(2)}, "error: path is empty; give the path of a file to read", "", api.MalformedMissingArgument},
		{"space filename", map[string]any{"path": " "}, "1\thello", "", ""},
		{"root folder", map[string]any{"path": "."}, "error: . is a folder; use list_files", api.ToolErrorIsFolder, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := tl.RunClassified(context.Background(), "read_file", c.args)
			if err != nil {
				t.Fatal(err)
			}
			if got.Text != c.want || got.ErrorKind != c.kind || got.MalformedClass != c.class || got.Parts != nil {
				t.Fatalf("got text %q, kind %q, malformed %q, parts %v; want text %q, kind %q, malformed %q", got.Text, got.ErrorKind, got.MalformedClass, got.Parts, c.want, c.kind, c.class)
			}
		})
	}
}
