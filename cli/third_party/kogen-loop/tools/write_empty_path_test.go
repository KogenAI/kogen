package tools

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/KogenAI/kogen-loop/api"
)

func TestWriteEmptyPath(t *testing.T) {
	for _, tool := range []string{WriteFileTool, ReplaceTextTool} {
		t.Run(tool, func(t *testing.T) {
			root := t.TempDir()
			write(t, root, "keep.txt", "a")
			args := map[string]any{"path": "", "content": "x"}
			if tool == ReplaceTextTool {
				args = map[string]any{"path": "", "old_text": "a", "new_text": "b"}
			}
			got, err := newTools(root, tool).RunClassified(context.Background(), tool, args)
			if err != nil {
				t.Fatal(err)
			}
			if got.Text != "error: path is empty; give the file to write" || got.ErrorKind != api.ToolErrorFile || got.MalformedClass != "" {
				t.Fatalf("unexpected refusal: %+v", got)
			}
			entries, err := os.ReadDir(root)
			if err != nil {
				t.Fatal(err)
			}
			if len(entries) != 1 || entries[0].Name() != "keep.txt" {
				t.Fatalf("workspace listing changed: %v", entries)
			}
			data, err := os.ReadFile(filepath.Join(root, "keep.txt"))
			if err != nil || string(data) != "a" {
				t.Fatalf("keep.txt = %q, err %v", data, err)
			}
		})
	}
}

func TestWriteNonemptyPath(t *testing.T) {
	for _, c := range []struct {
		path, content, want string
	}{
		{"notes/a.txt", "hi", "ok: created notes/a.txt (2 bytes)"},
		{" ", "x", "ok: created   (1 bytes)"},
	} {
		t.Run(c.path, func(t *testing.T) {
			root := t.TempDir()
			got, err := newTools(root, WriteFileTool).RunClassified(context.Background(), WriteFileTool, map[string]any{"path": c.path, "content": c.content})
			if err != nil {
				t.Fatal(err)
			}
			if got.Text != c.want || got.ErrorKind != "" || got.MalformedClass != "" {
				t.Fatalf("unexpected result: %+v", got)
			}
			data, err := os.ReadFile(filepath.Join(root, c.path))
			if err != nil || string(data) != c.content {
				t.Fatalf("file = %q, err %v; want %q", data, err, c.content)
			}
		})
	}
}
