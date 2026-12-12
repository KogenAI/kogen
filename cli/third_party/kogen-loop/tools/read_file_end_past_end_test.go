package tools

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestReadFileEndPastEnd(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	for _, c := range []struct {
		name, content, path string
		args                map[string]any
		want                string
	}{
		{"end only", "one\ntwo\nthree\n", "notes.txt", map[string]any{"end_line": int64(10)}, "1\tone\n2\ttwo\n3\tthree\n(end_line 10 is past the end of notes.txt; line count: 3)"},
		{"start range and literal path", "one\ntwo\nthree\nfour\n", "./notes.txt", map[string]any{"start_line": int64(2), "end_line": int64(50)}, "2\ttwo\n3\tthree\n4\tfour\n(end_line 50 is past the end of ./notes.txt; line count: 4)"},
		{"equal", "one\ntwo\nthree\n", "notes.txt", map[string]any{"end_line": int64(3)}, "1\tone\n2\ttwo\n3\tthree"},
		{"before", "one\ntwo\nthree\n", "notes.txt", map[string]any{"end_line": int64(2)}, "1\tone\n2\ttwo"},
		{"adjacent past end", "one\ntwo\nthree\n", "notes.txt", map[string]any{"end_line": int64(4)}, "1\tone\n2\ttwo\n3\tthree\n(end_line 4 is past the end of notes.txt; line count: 3)"},
		{"start past end wins", "one\ntwo\nthree\n", "notes.txt", map[string]any{"start_line": int64(9), "end_line": int64(20)}, "(start_line 9 is past the end of notes.txt; line count: 3)"},
		{"no final newline", "one\ntwo\nthree", "notes.txt", map[string]any{"end_line": int64(10)}, "1\tone\n2\ttwo\n3\tthree\n(end_line 10 is past the end of notes.txt; line count: 3)"},
	} {
		t.Run(c.name, func(t *testing.T) {
			if err := os.WriteFile(filepath.Join(root, "notes.txt"), []byte(c.content), 0o644); err != nil {
				t.Fatal(err)
			}
			tl := &Tools{Root: root, Enabled: []string{ReadFileTool}}
			c.args["path"] = c.path
			got, err := tl.RunClassified(context.Background(), ReadFileTool, c.args)
			if err != nil {
				t.Fatal(err)
			}
			if got.Text != c.want || got.ErrorKind != "" || got.MalformedClass != "" {
				t.Fatalf("got %q kind %q class %q; want %q with no error classification", got.Text, got.ErrorKind, got.MalformedClass, c.want)
			}
		})
	}
}
