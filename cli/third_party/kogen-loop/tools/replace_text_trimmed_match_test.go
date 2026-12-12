package tools

import (
	"testing"

	"github.com/KogenAI/kogen-loop/api"
)

func TestReplaceTextNotFoundNamesTrimmedMatch(t *testing.T) {
	t.Parallel()
	const plain = "error: f.txt: old_text not found"
	hint := func(line string) string {
		return plain + "; old_text matches once without its leading and trailing whitespace, starting at line " + line + "; remove that whitespace from old_text"
	}
	for _, c := range []struct{ name, content, old, want string }{
		{"leading spaces and trailing newline", "alpha\nbeta\ngamma\n", "  beta\n", hint("2")},
		{"trailing space", "alpha\nbeta\n", "beta ", hint("2")},
		{"blank lines and tabs", "alpha\nbeta\n", "\n\t\nalpha\t\n\n", hint("1")},
		{"ambiguous trimmed", "alpha\nbeta\nbeta\n", " beta ", plain},
		{"whitespace only", "alpha\n", "   ", plain},
		{"absent trimmed", "alpha\n", " zeta ", plain},
		{"carriage return is not trimmed", "alpha\nbeta\n", " beta\r ", plain},
		{"both hints", "alpha\r\nbeta\r\n", "alpha\n", plain + "; file uses CRLF line endings; match starting at line 1; use \"\\r\\n\" for line breaks in old_text" + hint("1")[len(plain):]},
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
