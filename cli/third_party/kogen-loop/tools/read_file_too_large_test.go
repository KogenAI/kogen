package tools

import (
	"context"
	"strings"
	"testing"

	"github.com/KogenAI/kogen-loop/api"
)

func TestReadFileTooLarge(t *testing.T) {
	root := t.TempDir()
	write(t, root, "big.txt", strings.Repeat("a", 4_194_305))
	write(t, root, "big.bin", strings.Repeat("\x00", 4_194_305))
	write(t, root, "at.txt", "first\n"+strings.Repeat("a", 4_194_298))
	write(t, root, "below.txt", "first\n"+strings.Repeat("a", 4_194_297))
	tl := newTools(root, "read_file")
	cases := []struct {
		name string
		args map[string]any
		want string
		kind string
	}{
		{"oversized", map[string]any{"path": "big.txt"}, "error: file too large to read: big.txt is 4194305 bytes; the limit is 4194304 bytes", api.ToolErrorFile},
		{"oversized range", map[string]any{"path": "big.txt", "start_line": int64(1), "end_line": int64(3)}, "error: file too large to read: big.txt is 4194305 bytes; the limit is 4194304 bytes", api.ToolErrorFile},
		{"path as given", map[string]any{"path": "./big.txt"}, "error: file too large to read: ./big.txt is 4194305 bytes; the limit is 4194304 bytes", api.ToolErrorFile},
		{"binary precedence", map[string]any{"path": "big.bin"}, "error: file too large to read: big.bin is 4194305 bytes; the limit is 4194304 bytes", api.ToolErrorFile},
		{"at limit", map[string]any{"path": "at.txt", "end_line": int64(1)}, "1\tfirst", ""},
		{"below limit", map[string]any{"path": "below.txt", "end_line": int64(1)}, "1\tfirst", ""},
		{"missing", map[string]any{"path": "missing.txt"}, "error: missing.txt does not exist", api.ToolErrorNotFound},
		{"folder", map[string]any{"path": "."}, "error: . is a folder; use list_files", api.ToolErrorIsFolder},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := tl.RunClassified(context.Background(), "read_file", c.args)
			if err != nil {
				t.Fatal(err)
			}
			if got.Text != c.want || got.ErrorKind != c.kind || got.MalformedClass != "" || got.Parts != nil {
				t.Fatalf("got text %.200q, kind %q, malformed %q, parts %v; want text %q, kind %q", got.Text, got.ErrorKind, got.MalformedClass, got.Parts, c.want, c.kind)
			}
		})
	}
}
