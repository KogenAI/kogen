package tools

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/KogenAI/kogen-loop/api"
)

func TestReplaceTextTooLarge(t *testing.T) {
	for _, c := range []struct {
		name, path, oldText string
		size                int
		want, kind          string
	}{
		{"oversized", "big.txt", "alpha", 4_194_305, "error: file too large to edit: big.txt is 4194305 bytes; the limit is 4194304 bytes", api.ToolErrorFile},
		{"path as given", "./big.txt", "alpha", 4_194_305, "error: file too large to edit: ./big.txt is 4194305 bytes; the limit is 4194304 bytes", api.ToolErrorFile},
		{"absent text", "big.txt", "absent", 4_194_305, "error: file too large to edit: big.txt is 4194305 bytes; the limit is 4194304 bytes", api.ToolErrorFile},
		{"at limit", "at.txt", "alpha", 4_194_304, "ok: replaced 1 occurrence at line 1; file now has 1 lines", ""},
		{"below limit", "below.txt", "alpha", 4_194_303, "ok: replaced 1 occurrence at line 1; file now has 1 lines", ""},
		{"missing", "missing.txt", "alpha", 0, "error: missing.txt does not exist", api.ToolErrorNotFound},
	} {
		t.Run(c.name, func(t *testing.T) {
			root := t.TempDir()
			var content string
			if c.size != 0 {
				content = "alpha" + strings.Repeat("a", c.size-len("alpha"))
				write(t, root, c.path, content)
			}
			got, err := newTools(root, ReplaceTextTool).RunClassified(context.Background(), ReplaceTextTool, map[string]any{
				"path": c.path, "old_text": c.oldText, "new_text": "omega",
			})
			if err != nil {
				t.Fatal(err)
			}
			if got.Text != c.want || got.ErrorKind != c.kind || got.MalformedClass != "" || got.Parts != nil {
				t.Fatalf("got %+v; want text %q and kind %q", got, c.want, c.kind)
			}
			data, err := os.ReadFile(filepath.Join(root, c.path))
			if c.size == 0 {
				if !os.IsNotExist(err) {
					t.Fatalf("missing file read error = %v; want not found", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			want := content
			if c.kind == "" {
				want = "omega" + content[len("alpha"):]
			}
			if string(data) != want {
				t.Fatal("file bytes differ from expected content")
			}
		})
	}
}
