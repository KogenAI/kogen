package tools

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/KogenAI/kogen-loop/api"
)

func replaceTextCase(t *testing.T, content, oldText string) (Classified, string) {
	t.Helper()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(root, "f.txt")
	if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	tl := newTools(root, ReplaceTextTool)
	got, err := tl.RunClassified(context.Background(), ReplaceTextTool, map[string]any{"path": "f.txt", "old_text": oldText, "new_text": "NEW"})
	if err != nil {
		t.Fatal(err)
	}
	after, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	return got, string(after)
}

func TestReplaceTextAmbiguityNamesCountAndLines(t *testing.T) {
	t.Parallel()
	for _, c := range []struct{ name, content, old, want string }{
		{"two", "a\nx = 1\nb\nc\nx = 1\n", "x = 1", "error: f.txt: old_text is ambiguous: it occurs 2 times, starting on lines 2, 5"},
		{"five", "foo\nfoo\nfoo\nfoo\nfoo\n", "foo", "error: f.txt: old_text is ambiguous: it occurs 5 times, starting on lines 1, 2, 3, 4, 5"},
		{"seven", strings.Repeat("foo\n", 7), "foo", "error: f.txt: old_text is ambiguous: it occurs 7 times, starting on lines 1, 2, 3, 4, 5 (more occurrences exist)"},
		{"same line", "aa bb aa\nz\naa", "aa", "error: f.txt: old_text is ambiguous: it occurs 3 times, starting on lines 1, 1, 3"},
		{"multiline old", "k\nl\nk\nl\nm\nk\nl\n", "k\nl", "error: f.txt: old_text is ambiguous: it occurs 3 times, starting on lines 1, 3, 6"},
	} {
		got, after := replaceTextCase(t, c.content, c.old)
		if got.Text != c.want || got.ErrorKind != api.ToolErrorFile {
			t.Errorf("%s: got %q (%v), want %q file error", c.name, got.Text, got.ErrorKind, c.want)
		}
		if after != c.content {
			t.Errorf("%s: file changed to %q", c.name, after)
		}
	}
}

func TestReplaceTextRefusesEmptyOldText(t *testing.T) {
	t.Parallel()
	for _, content := range []string{"", "abc"} {
		got, after := replaceTextCase(t, content, "")
		if got.Text != "error: f.txt: old_text must not be empty" || got.ErrorKind != api.ToolErrorFile {
			t.Errorf("got %q (%v)", got.Text, got.ErrorKind)
		}
		if after != content {
			t.Errorf("file changed to %q", after)
		}
	}
}

func TestReplaceTextUniqueStillReplaces(t *testing.T) {
	t.Parallel()
	got, after := replaceTextCase(t, "a\nx = 1\nb\n", "x = 1")
	if got.Text != "ok: replaced 1 occurrence at line 2; file now has 3 lines" || got.ErrorKind != "" || after != "a\nNEW\nb\n" {
		t.Errorf("got %q (%v), file %q", got.Text, got.ErrorKind, after)
	}
}

func TestReplaceTextCRLFOnlyMiss(t *testing.T) {
	t.Parallel()
	for _, c := range []struct{ content, line string }{
		{"one\r\nalpha\r\nbeta\r\nthree\r\n", "2"},
		{"alpha\r\nbeta\r\n", "1"},
	} {
		got, after := replaceTextCase(t, c.content, "alpha\nbeta")
		if got.ErrorKind != api.ToolErrorFile || !strings.HasPrefix(got.Text, "error: f.txt: old_text not found") || !strings.Contains(got.Text, "CRLF") || !strings.Contains(got.Text, "starting at line "+c.line) {
			t.Errorf("got %q (%v)", got.Text, got.ErrorKind)
		}
		if after != c.content {
			t.Errorf("file changed to %q", after)
		}
	}
}

func TestReplaceTextMissWithoutCRLFHint(t *testing.T) {
	t.Parallel()
	for _, content := range []string{
		"alpha\r\ngamma\r\n",
		"alpha\ngamma\n",
		"alpha\r\nbeta\r\nalpha\r\nbeta\r\n",
	} {
		got, after := replaceTextCase(t, content, "alpha\nbeta")
		if got.Text != "error: f.txt: old_text not found" || got.ErrorKind != api.ToolErrorFile {
			t.Errorf("got %q (%v)", got.Text, got.ErrorKind)
		}
		if after != content {
			t.Errorf("file changed to %q", after)
		}
	}
}

func TestReplaceTextSingleLinePreservesCRLF(t *testing.T) {
	t.Parallel()
	got, after := replaceTextCase(t, "alpha\r\nbeta\r\n", "beta")
	if got.Text != "ok: replaced 1 occurrence at line 2; file now has 2 lines" || got.ErrorKind != "" || after != "alpha\r\nNEW\r\n" {
		t.Errorf("got %q (%v), file %q", got.Text, got.ErrorKind, after)
	}
}

func TestReplaceTextReportsChangedLineAndEditedLineCount(t *testing.T) {
	t.Parallel()
	for _, c := range []struct{ name, content, old, replacement, want, after string }{
		{"third line", "one\ntwo\nthree\nfour\n", "three", "3", "ok: replaced 1 occurrence at line 3; file now has 4 lines", "one\ntwo\n3\nfour\n"},
		{"multiline match", "a\nb\nc\nd", "b\nc", "x", "ok: replaced 1 occurrence at line 2; file now has 3 lines", "a\nx\nd"},
		{"adds lines", "x\ny\n", "y", "p\nq\nr", "ok: replaced 1 occurrence at line 2; file now has 4 lines", "x\np\nq\nr\n"},
	} {
		t.Run(c.name, func(t *testing.T) {
			root, err := filepath.EvalSymlinks(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			file := filepath.Join(root, "f.txt")
			if err := os.WriteFile(file, []byte(c.content), 0o644); err != nil {
				t.Fatal(err)
			}
			tl := newTools(root, ReplaceTextTool)
			got, err := tl.RunClassified(context.Background(), ReplaceTextTool, map[string]any{"path": "f.txt", "old_text": c.old, "new_text": c.replacement})
			if err != nil {
				t.Fatal(err)
			}
			if got.Text != c.want || got.ErrorKind != "" {
				t.Errorf("got %q (%v), want %q success", got.Text, got.ErrorKind, c.want)
			}
			after, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			if string(after) != c.after {
				t.Errorf("file = %q, want %q", after, c.after)
			}
		})
	}
}
