package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/KogenAI/kogen-executor/executor"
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

// The engine's receipt decorator consumes the adapter's public start event.
// Real runtime selection and interleaved processes are covered by acceptance.
type receiptStartExecutor struct {
	executor.Executor
	event map[string]any
}

func (e receiptStartExecutor) Start(_ context.Context, _ executor.Task, emit executor.Sink) (executor.Session, error) {
	emit(e.event)
	return nil, nil
}

func TestClaudeCodeReceiptsOwnStartIdentity(t *testing.T) {
	root := t.TempDir()
	writeResult := func(id, data string) string {
		t.Helper()
		path := filepath.Join(root, ".kogen", "local", "runs", id, "result.json")
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	start := func(r *claudeCodeReceipts, id, role, version, source string) {
		t.Helper()
		event := map[string]any{"event": "executor_started", "claude_code_version": version, "claude_code_source": source}
		e := receiptExecutor{Executor: receiptStartExecutor{event: event}, receipts: r}
		forwarded := false
		_, err := e.Start(context.Background(), executor.Task{RunID: id, Role: role}, func(got map[string]any) {
			forwarded = got["claude_code_version"] == version
		})
		if err != nil || !forwarded {
			t.Fatalf("start: %v, forwarded=%v", err, forwarded)
		}
		// Publication must retain copied values, not the mutable event object.
		event["claude_code_version"] = "later selection"
		event["claude_code_source"] = "later selection"
	}
	var a, b claudeCodeReceipts
	start(&a, "A", executor.RoleBuild, "2.1.318", "pinned")
	start(&b, "B", executor.RoleBuild, "2.1.319", "updated")
	foreign := writeResult("B", `{"status":"stopped"}`)
	if err := b.stamp(root); err != nil {
		t.Fatal(err)
	}
	// The foreign builder changes its completed result while A is still alive.
	foreignData := `{"status":"changed","claude_code_version":"2.1.319","claude_code_source":"updated"}`
	writeResult("B", foreignData)
	own := writeResult("A", `{"status":"stopped"}`)
	// A review start must not overwrite A's builder identity.
	start(&a, "A", executor.RoleReview, "2.1.320", "updated")
	if err := a.stamp(root); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(foreign)
	if err != nil || string(got) != foreignData {
		t.Fatalf("foreign result changed: %s (%v)", got, err)
	}
	got, err = os.ReadFile(own)
	if err != nil {
		t.Fatal(err)
	}
	var result map[string]any
	if err := json.Unmarshal(got, &result); err != nil {
		t.Fatal(err)
	}
	if result["claude_code_version"] != "2.1.318" || result["claude_code_source"] != "pinned" || result["status"] != "stopped" {
		t.Fatalf("own result = %s", got)
	}
}
