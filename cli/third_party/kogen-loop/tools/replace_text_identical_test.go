package tools

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/KogenAI/kogen-loop/api"
)

func replaceTextSame(t *testing.T, content, text string) (Classified, string, time.Time, time.Time) {
	t.Helper()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(root, "f.txt")
	if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	past := time.Date(2001, 2, 3, 4, 5, 6, 0, time.UTC)
	if err := os.Chtimes(file, past, past); err != nil {
		t.Fatal(err)
	}
	tl := newTools(root, ReplaceTextTool)
	got, err := tl.RunClassified(context.Background(), ReplaceTextTool, map[string]any{"path": "f.txt", "old_text": text, "new_text": text})
	if err != nil {
		t.Fatal(err)
	}
	after, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	return got, string(after), past, info.ModTime()
}

func TestReplaceTextRefusesIdenticalText(t *testing.T) {
	t.Parallel()
	got, after, past, mod := replaceTextSame(t, "one\ntwo\n", "two")
	if got.Text != "error: f.txt: old_text and new_text are identical; nothing to change" || got.MalformedClass != api.MalformedConflictingArguments || got.ErrorKind != "" {
		t.Errorf("got %q (class %v, kind %v)", got.Text, got.MalformedClass, got.ErrorKind)
	}
	if after != "one\ntwo\n" || !mod.Equal(past) {
		t.Errorf("file changed: %q, mtime %v want %v", after, mod, past)
	}
}

func TestReplaceTextIdenticalTextKeepsEarlierRefusals(t *testing.T) {
	t.Parallel()
	for _, c := range []struct{ name, content, text, want string }{
		{"not found", "alpha\n", "beta", "error: f.txt: old_text not found"},
		{"empty", "alpha\n", "", "error: f.txt: old_text must not be empty"},
		{"ambiguous", "x\nx\n", "x", "error: f.txt: old_text is ambiguous: it occurs 2 times, starting on lines 1, 2"},
	} {
		got, after, _, _ := replaceTextSame(t, c.content, c.text)
		if got.Text != c.want || got.ErrorKind != api.ToolErrorFile || got.MalformedClass != "" {
			t.Errorf("%s: got %q (kind %v, class %v)", c.name, got.Text, got.ErrorKind, got.MalformedClass)
		}
		if after != c.content {
			t.Errorf("%s: file changed to %q", c.name, after)
		}
	}
}
