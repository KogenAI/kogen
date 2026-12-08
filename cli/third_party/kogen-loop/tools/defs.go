package tools

import (
	"fmt"
)

// Generic tool names. Kogen's workflow tools (finish, report_blocker, the submit_* tools,
// shape_batch, worker_result and the probe definition) stay in Kogen.
const (
	ShellTool         = "shell"
	ViewImageTool     = "view_image"
	ReadFileTool      = "read_file"
	WriteFileTool     = "write_file"
	ReplaceTextTool   = "replace_text"
	ListFilesTool     = "list_files"
	SearchTextTool    = "search_text"
	DocumentationTool = "documentation"
)

// Names lists the generic tool names accepted by Definition.
func Names() []string {
	return []string{
		ReadFileTool, WriteFileTool, ReplaceTextTool, ListFilesTool, SearchTextTool,
		ShellTool, ViewImageTool, DocumentationTool,
	}
}

// ProbeTool is the name of the probe callback seam of Tools. It is a Kogen-named residue:
// the probe tool, its definition and its scratch copy belong to Kogen's shaper, which sets
// Tools.Probe. The definition is not here.
const ProbeTool = "probe"

func fun(name, description string, props map[string]any, required ...string) map[string]any {
	req := make([]any, len(required))
	for i, r := range required {
		req[i] = r
	}
	return map[string]any{
		"type":        "function",
		"name":        name,
		"description": description,
		"parameters": map[string]any{
			"type":                 "object",
			"properties":           props,
			"required":             req,
			"additionalProperties": false,
		},
		"strict": false,
	}
}

func str() map[string]any     { return map[string]any{"type": "string"} }
func integer() map[string]any { return map[string]any{"type": "integer"} }
func strList() map[string]any {
	return map[string]any{"type": "array", "items": str()}
}

// pathAndContent is the {path, content} object of the file lists.
func pathAndContent(minItems bool) map[string]any {
	l := map[string]any{
		"type": "array",
		"items": map[string]any{
			"type":       "object",
			"properties": map[string]any{"path": str(), "content": str()},
			"required":   []any{"path", "content"},
		},
	}
	if minItems {
		l["minItems"] = 1
	}
	return l
}

// Definition returns the model-facing definition of a generic tool: shell, view_image,
// read_file, write_file, replace_text, list_files, search_text or documentation.
// The second result is false for any other name,
// including Kogen's workflow tools.
func Definition(name string) (map[string]any, bool) {
	switch name {
	case ShellTool:
		return fun(name,
			"Run a command with /bin/sh -c in the repository root, or retrieve it using its handle. Supply exactly one of command or handle. A new command waits up to 45 seconds; retrieval waits up to 30 seconds, or 300 seconds for this retrieval only with long_wait: true. Both return immediately on completion; running commands continue and return JSON with status, handle and cumulative output. Retrieval returns running or completed JSON with exit_status and cumulative output. Commands are stopped at round end. stdin is closed; stdout and stderr are combined. Request independent repository searches, file reads and bounded diff inspections in one response as separate tool calls when their arguments are known. If a call depends on an earlier result, wait for that result. Keep writes and effectful shell calls ordered; do not combine effects into a shell script or run them in parallel.",
			map[string]any{"command": str(), "handle": str(), "long_wait": map[string]any{"type": "boolean"}}), true
	case ViewImageTool:
		return fun(name,
			"View one selected local static non-interlaced RGB8 PNG (1..131072 bytes, dimensions 1..2048) inside the repository root; paths outside it, symlinks leaving it and ~ are refused. Read-only; no capture or provenance inference. Provider preprocessing may change resolution.",
			map[string]any{"path": str()}, "path"), true
	case ReadFileTool:
		return fun(name,
			"Read a file of the repository, with line numbers. Paths are relative to the repository root; absolute paths and symlinks must stay inside the root, and ~ is refused.",
			map[string]any{"path": str(), "start_line": integer(), "end_line": integer()}, "path"), true
	case WriteFileTool:
		return fun(name,
			"Write the whole content of a file of the repository (created with its folders if needed).",
			map[string]any{"path": str(), "content": str()}, "path", "content"), true
	case ReplaceTextTool:
		return fun(name,
			"Replace the single occurrence of old_text with new_text in an existing file of the repository; the rest of the file stays as it was. The call fails, leaving the file unchanged, when old_text is not found or occurs more than once: give enough surrounding text to make it unique.",
			map[string]any{"path": str(), "old_text": str(), "new_text": str()}, "path", "old_text", "new_text"), true
	case ListFilesTool:
		return fun(name,
			"List the repository's files (tracked and untracked, not ignored), optionally under a folder inside the repository root; paths outside it, symlinks leaving it and ~ are refused. Each path is printed as named, except that a name holding a control or other non-printable character or invalid UTF-8, or starting with \", is printed as a Go double-quoted string literal (for example \"a\\nb.txt\"): decode it to get the path.",
			map[string]any{"path": str()}), true
	case SearchTextTool:
		return fun(name,
			"Search the repository's files for a regular expression, optionally under a path inside the repository root; paths outside it, symlinks leaving it and ~ are refused. Patterns use RE2 syntax (Go's regexp package) on every host and match within one line: \\b, \\d, \\s, \\w, alternation and classes work, and a pattern RE2 cannot express, such as a backreference or lookaround, returns an error instead of no matches. Returns path:line:text matches. Each path is printed as named, except that a name holding a control or other non-printable character or invalid UTF-8, or starting with \", is printed as a Go double-quoted string literal (for example \"a\\nb.txt\"): decode it to get the path.",
			map[string]any{"pattern": str(), "path": str()}, "pattern"), true
	case DocumentationTool:
		return fun(name,
			"Shape documentation lookup discovers sources and retrieves current authoritative documentation. A fetch may pass offset, a byte index into the page body, and find, text that starts the body at its first matching heading or line; the result reports body_total and next_offset for reading the rest.",
			map[string]any{
				"operation": map[string]any{"type": "string", "enum": []any{"search", "fetch"}},
				"query":     str(),
				"url":       str(),
				"offset":    map[string]any{"type": "integer"},
				"find":      str(),
				"base": map[string]any{
					"type":        "string",
					"description": "Optional origin. When present, every request in this call uses that origin and no other host.",
				},
			}, "operation"), true
	}
	return nil, false
}

// Definition returns the generic definition of name. Callers pass these definitions and
// the same Tools instance to Round.
func (t *Tools) Definition(name string) (map[string]any, bool) {
	return Definition(name)
}

// FunctionDefinition returns the model-facing definition of a caller-owned tool: the full
// parameters schema as given and the chosen Boolean strict option. The generic Definition
// and Defs keep their strict:false defaults.
func (t *Tools) FunctionDefinition(name, description string, parameters map[string]any, strict bool) map[string]any {
	return map[string]any{
		"type":        "function",
		"name":        name,
		"description": description,
		"parameters":  parameters,
		"strict":      strict,
	}
}

// Defs returns the definition of each named generic tool, in order. A name that is not a
// generic tool panics: the names are fixed by the program. Kogen's own definitions are not
// available here; a caller that mixes them builds its list from Definition and its own.
func Defs(names ...string) []map[string]any {
	out := make([]map[string]any, len(names))
	for i, n := range names {
		d, ok := Definition(n)
		if !ok {
			panic(fmt.Sprintf("tools: unknown tool %q", n))
		}
		out[i] = d
	}
	return out
}

// AsAny is the definitions as the Tools list of a provider.Request.
func AsAny(defs ...[]map[string]any) []any {
	var out []any
	for _, d := range defs {
		for _, m := range d {
			out = append(out, m)
		}
	}
	return out
}
