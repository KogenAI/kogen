package claudecode

import (
	"testing"

	"github.com/KogenAI/kogen-executor/executor"
)

var promptRoles = []string{executor.RoleShape, executor.RoleBuild, executor.RoleReview}

// FirstPromptBytes is what Kogen measures before sending, so it must equal the byte length of
// the first prompt a session sends for the same role and brief.
func TestFirstPromptBytesEqualsFirstPromptLength(t *testing.T) {
	brief := executor.Brief{Stable: "stable authority\nsecond line", Dynamic: "dynamic evidence"}
	for _, role := range promptRoles {
		t.Run(role, func(t *testing.T) {
			got := (&adapter{}).FirstPromptBytes(role, brief)
			if want := len(firstPrompt(role, brief)); got != want {
				t.Errorf("FirstPromptBytes(%q) = %d, want len(firstPrompt) = %d", role, got, want)
			}
			sent := (&session{role: role, task: executor.Task{Brief: brief}}).prompt(1, executor.Input{})
			if got != len(sent) {
				t.Errorf("FirstPromptBytes(%q) = %d, want the %d bytes of the round 1 prompt", role, got, len(sent))
			}
		})
	}
}

// A brief of multibyte text is counted in UTF-8 bytes, not runes.
func TestFirstPromptBytesCountsUTF8Bytes(t *testing.T) {
	// "é日😀" is 3 runes and 2+3+4 = 9 bytes; "ü—" is 2 runes and 2+3 = 5 bytes.
	brief := executor.Brief{Stable: "é日😀", Dynamic: "ü—"}
	for _, role := range promptRoles {
		t.Run(role, func(t *testing.T) {
			got := (&adapter{}).FirstPromptBytes(role, brief)
			if want := len(constraintsFor(role)) + len("\n\n") + 9 + len("\n\n") + 5; got != want {
				t.Errorf("FirstPromptBytes(%q) = %d, want %d UTF-8 bytes", role, got, want)
			}
			if want := len(firstPrompt(role, brief)); got != want {
				t.Errorf("FirstPromptBytes(%q) = %d, want len(firstPrompt) = %d", role, got, want)
			}
		})
	}
}
