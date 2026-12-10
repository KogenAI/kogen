package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPublishClaudeCodeReceiptPreservesPermissions(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "result.json")
	if err := os.WriteFile(path, []byte("{\"status\":\"landed\"}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, 0o640); err != nil {
		t.Fatal(err)
	}
	data := []byte("{\"status\":\"landed\",\"claude_code_version\":\"2.1.318\",\"claude_code_source\":\"pinned\"}\n")
	if err := publishClaudeCodeReceipt(path, data); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(data) {
		t.Fatalf("result = %q, want %q", got, data)
	}
	st, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if st.Mode().Perm() != 0o640 {
		t.Fatalf("permissions = %o, want 640", st.Mode().Perm())
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "result.json" {
		t.Fatalf("unexpected files after publication: %v", entries)
	}
}
