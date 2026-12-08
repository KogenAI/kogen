package tools

import (
	"context"
	"testing"

	"github.com/KogenAI/kogen-loop/api"
)

func TestSearchTextEmptyPattern(t *testing.T) {
	_, root := newRepo(t)
	write(t, root, "a.txt", "alpha line\n\nbeta line\n")
	commitAll(t, root)
	tl := newTools(root, SearchTextTool)
	for _, tc := range []struct {
		name, want, kind, malformed string
		args                        map[string]any
	}{
		{
			name: "empty",
			args: map[string]any{"pattern": ""},
			want: "error: pattern is empty; give a regular expression to search for",
			kind: api.ToolErrorGit,
		},
		{
			name: "single character",
			args: map[string]any{"pattern": "."},
			want: "a.txt:1:alpha line\na.txt:3:beta line",
		},
		{
			name:      "missing argument",
			args:      map[string]any{},
			want:      "error: argument pattern must be a string",
			malformed: api.MalformedMissingArgument,
		},
		{
			name: "outside root takes precedence",
			args: map[string]any{"pattern": "", "path": "../outside"},
			want: "error: ../outside: path is outside the repository root; reads are confined to the repository root",
			kind: api.ToolErrorOutsideRoot,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			out, err := tl.RunClassified(context.Background(), SearchTextTool, tc.args)
			if err != nil || out.Text != tc.want || out.ErrorKind != tc.kind || out.MalformedClass != tc.malformed {
				t.Fatalf("RunClassified = %+v, %v; want text %q, kind %q, malformed %q", out, err, tc.want, tc.kind, tc.malformed)
			}
		})
	}
}
