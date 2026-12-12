package tools

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/KogenAI/kogen-loop/api"
)

func TestReplaceTextEmptyOldTextFirst(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		name, path, oldText, want, kind string
	}{
		{"missing empty", "missing.txt", "", "error: missing.txt: old_text must not be empty", api.ToolErrorFile},
		{"existing empty", "notes.txt", "", "error: notes.txt: old_text must not be empty", api.ToolErrorFile},
		{"missing non-empty", "missing.txt", "alpha", "error: missing.txt does not exist", api.ToolErrorNotFound},
		{"folder empty", "docs/", "", "error: docs/: old_text must not be empty", api.ToolErrorFile},
	} {
		t.Run(c.name, func(t *testing.T) {
			root := t.TempDir()
			if c.path == "notes.txt" {
				write(t, root, "notes.txt", "alpha\nbeta\n")
			}
			if c.path == "docs/" {
				if err := os.Mkdir(filepath.Join(root, "docs"), 0o755); err != nil {
					t.Fatal(err)
				}
			}
			got, err := newTools(root, ReplaceTextTool).RunClassified(context.Background(), ReplaceTextTool, map[string]any{
				"path": c.path, "old_text": c.oldText, "new_text": "beta",
			})
			if err != nil {
				t.Fatal(err)
			}
			if got.Text != c.want || got.ErrorKind != c.kind || got.MalformedClass != "" {
				t.Errorf("got %+v, want text %q and kind %q", got, c.want, c.kind)
			}
			entries, err := os.ReadDir(root)
			if err != nil {
				t.Fatal(err)
			}
			switch c.path {
			case "missing.txt":
				if len(entries) != 0 {
					t.Errorf("unexpected entries: %v", entries)
				}
			case "notes.txt":
				data, err := os.ReadFile(filepath.Join(root, "notes.txt"))
				if err != nil || string(data) != "alpha\nbeta\n" {
					t.Errorf("file = %q, error %v; want unchanged bytes", data, err)
				}
			case "docs/":
				if len(entries) != 1 || entries[0].Name() != "docs" || !entries[0].IsDir() {
					t.Errorf("want only docs folder, got %v", entries)
				}
			}
		})
	}
}
