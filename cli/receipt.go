package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"github.com/KogenAI/kogen-coordinator/project"
	"github.com/KogenAI/kogen-executor/core"
	"github.com/KogenAI/kogen-executor/executor"
	"kogen/internal/claudecode"
)

// claudeCodeReceipts belongs to one engine invocation. Start events contain the
// identity already captured by the adapter, not a later runtime selection.
type claudeCodeReceipts struct {
	mu    sync.Mutex
	byRun map[string]claudeCodeReceipt
}

type claudeCodeReceipt struct {
	version string
	source  string
}

func (r *claudeCodeReceipts) external(role project.Role) (executor.Executor, error) {
	e, err := externalExecutor(role)
	if err != nil {
		return nil, err
	}
	return receiptExecutor{Executor: e, receipts: r}, nil
}

type receiptExecutor struct {
	executor.Executor
	receipts *claudeCodeReceipts
}

func (e receiptExecutor) Start(ctx context.Context, task executor.Task, emit executor.Sink) (executor.Session, error) {
	return e.Executor.Start(ctx, task, func(event map[string]any) {
		if task.Role == executor.RoleBuild && event["event"] == "executor_started" {
			version, _ := event["claude_code_version"].(string)
			source, _ := event["claude_code_source"].(string)
			e.receipts.mu.Lock()
			if e.receipts.byRun == nil {
				e.receipts.byRun = make(map[string]claudeCodeReceipt)
			}
			e.receipts.byRun[task.RunID] = claudeCodeReceipt{version: claudecode.FirstField(version), source: source}
			e.receipts.mu.Unlock()
		}
		if emit != nil {
			emit(event)
		}
	})
}

// stamp adds receipts only to attempts whose builders this invocation started.
// A foreign result is never selected by its creation or modification time.
func (r *claudeCodeReceipts) stamp(project string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	var failures []error
	for id, builder := range r.byRun {
		p := filepath.Join(project, ".kogen", "local", "runs", id, "result.json")
		data, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		var result map[string]any
		if core.DecodeJSON(data, &result) != nil || result == nil {
			continue
		}
		result["claude_code_version"] = builder.version
		result["claude_code_source"] = builder.source
		out, err := core.EncodeJSON(result)
		if err != nil {
			continue
		}
		if err := publishClaudeCodeReceipt(p, append(out, '\n')); err != nil {
			failures = append(failures, fmt.Errorf("write receipt %s: %w", p, err))
		}
	}
	return errors.Join(failures...)
}

func publishClaudeCodeReceipt(path string, data []byte) error {
	st, err := os.Stat(path)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".receipt-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err := tmp.Chmod(st.Mode().Perm()); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}
