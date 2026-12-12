package tools

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/KogenAI/kogen-loop/api"
)

func TestReplaceTextBinary(t *testing.T) {
	t.Parallel()
	const binary = "error: f: binary file (contains a NUL byte or is not valid UTF-8); not edited"
	for _, c := range []struct {
		name, content, oldText, newText, want, kind string
	}{
		{"nul byte", "ab\x00cd", "cd", "xy", binary, api.ToolErrorFile},
		{"invalid utf-8", "caf\xe9 latte", "latte", "mocha", binary, api.ToolErrorFile},
		{"nul byte old_text absent", "ab\x00cd", "zzz", "xy", binary, api.ToolErrorFile},
		{"non-ascii text", "héllo wörld", "wörld", "there", "ok: replaced 1 occurrence at line 1; file now has 1 lines", ""},
	} {
		t.Run(c.name, func(t *testing.T) {
			root := t.TempDir()
			write(t, root, "f", c.content)
			got, err := newTools(root, ReplaceTextTool).RunClassified(context.Background(), ReplaceTextTool, map[string]any{
				"path": "f", "old_text": c.oldText, "new_text": c.newText,
			})
			if err != nil {
				t.Fatal(err)
			}
			if got.Text != c.want || got.ErrorKind != c.kind || got.MalformedClass != "" {
				t.Errorf("got %+v, want text %q and kind %q", got, c.want, c.kind)
			}
			wantFile := c.content
			if c.kind == "" {
				wantFile = "héllo there"
			}
			data, err := os.ReadFile(filepath.Join(root, "f"))
			if err != nil || string(data) != wantFile {
				t.Errorf("file = %q, error %v; want %q", data, err, wantFile)
			}
		})
	}
}
