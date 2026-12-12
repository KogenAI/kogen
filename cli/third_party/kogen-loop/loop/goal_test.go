package loop

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"github.com/KogenAI/kogen-loop/provider"
	"github.com/KogenAI/kogen-loop/tools"
)

func TestGoalErrorsAndResumeReached(t *testing.T) {
	ctx := context.Background()
	sentinel := errors.New("goal failure")
	g := GoalLoop{Goal: func(context.Context) ([]string, error) { return nil, sentinel }}
	if _, err := g.Resume(ctx); err != sentinel {
		t.Fatalf("goal error = %v", err)
	}
	g.Goal = func(context.Context) ([]string, error) { return nil, nil }
	result, err := g.Resume(ctx)
	if err != nil || result.Outcome != GoalReached || result.Turns != 0 || result.Conversations != 0 {
		t.Fatalf("result = %+v, error = %v", result, err)
	}
	sentinel = errors.New("tree failure")
	g.Goal = func(context.Context) ([]string, error) { return []string{"open"}, nil }
	g.Tree = func(context.Context) (string, error) { return "", sentinel }
	if _, err := g.Resume(ctx); err != sentinel {
		t.Fatalf("tree error = %v", err)
	}
}

func TestGoalErrorsAfterTurn(t *testing.T) {
	ctx := context.Background()
	sentinel := errors.New("failure")
	for _, treeFailure := range []bool{false, true} {
		g := GoalLoop{
			Requester: &scriptRequester{script: [][]map[string]any{{{"type": "message", "role": "assistant"}}}},
			Goal: func(context.Context) ([]string, error) {
				if !treeFailure {
					return nil, sentinel
				}
				return []string{"open"}, nil
			},
			Tree: func(context.Context) (string, error) { return "", sentinel },
		}
		if _, err := g.Run(ctx, nil); err != sentinel {
			t.Fatalf("treeFailure %v: error = %v", treeFailure, err)
		}
	}
}

func TestGoalStuckStopsBatchAndHidesFinish(t *testing.T) {
	calls := 0
	rq := &scriptRequester{script: [][]map[string]any{{
		{"type": "function_call", "call_id": "s", "name": "stuck", "arguments": "{\"reason\":\"blocked\",\"affected\":[\"a\"]}"},
		{"type": "function_call", "call_id": "x", "name": "other", "arguments": "{}"},
	}}}
	g := GoalLoop{Round: Round{Definitions: []any{TerminalDefinition(FinishTool)}}, Requester: rq,
		Goal:  func(context.Context) ([]string, error) { t.Fatal("goal called after stuck"); return nil, nil },
		Hooks: Hooks{BeforeCall: func(_ context.Context, _ tools.Call, _ []any) error { calls++; return nil }},
	}
	result, err := g.Run(context.Background(), nil)
	if err != nil || result.Outcome != GoalStuck || result.Stuck.Reason != "blocked" || calls != 1 {
		t.Fatalf("result=%+v calls=%d err=%v", result, calls, err)
	}
}

type goalDefinitionRequester struct {
	t *testing.T
}

func (r goalDefinitionRequester) Request(_ context.Context, req Request) (*provider.Response, []any, error) {
	if len(req.Tools) != 1 || !reflect.DeepEqual(req.Tools[0], StuckDefinition()) {
		r.t.Fatalf("definitions: %#v", req.Tools)
	}
	return &provider.Response{Items: []map[string]any{{"type": "message", "role": "assistant"}}}, req.Input, nil
}

func TestGoalDefinitions(t *testing.T) {
	g := GoalLoop{Round: Round{Definitions: []any{TerminalDefinition(FinishTool)}}, Requester: goalDefinitionRequester{t}, Goal: func(context.Context) ([]string, error) { return nil, nil }}
	if result, err := g.Run(context.Background(), nil); err != nil || result.Outcome != GoalReached {
		t.Fatalf("result=%+v err=%v", result, err)
	}
}

func TestGoalErrorPaths(t *testing.T) {
	sentinel := errors.New("sentinel")
	ctx := context.Background()
	g := GoalLoop{Goal: func(context.Context) ([]string, error) { return []string{"open"}, nil }, Tree: func(context.Context) (string, error) { return "tree", nil }, Diff: func(context.Context) (string, error) { return "", sentinel }}
	if _, err := g.Resume(ctx); err != sentinel {
		t.Fatalf("diff error: %v", err)
	}
	g.Requester = errorGoalRequester{sentinel}
	if _, err := g.Run(ctx, nil); err != sentinel {
		t.Fatalf("requester error: %v", err)
	}
	g.Hooks.BeforeRequest = func(context.Context, []any) error { return sentinel }
	if _, err := g.Run(ctx, nil); err != sentinel {
		t.Fatalf("hook error: %v", err)
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := g.Resume(cancelled); err != context.Canceled {
		t.Fatalf("context error: %v", err)
	}
}

type errorGoalRequester struct{ err error }

func (r errorGoalRequester) Request(context.Context, Request) (*provider.Response, []any, error) {
	return nil, nil, r.err
}

func TestGoalUnchangedWithoutStronger(t *testing.T) {
	rq := &scriptRequester{script: [][]map[string]any{call("read"), call("read"), call("read"), call("read")}}
	g := GoalLoop{Requester: rq, Goal: func(context.Context) ([]string, error) { return []string{"open"}, nil }, Tree: func(context.Context) (string, error) { return "tree", nil }, Diff: func(context.Context) (string, error) { return "", nil }}
	result, err := g.Run(context.Background(), nil)
	if err != nil || result.Outcome != GoalUnchanged || result.Turns != 4 || result.Conversations != 2 || !reflect.DeepEqual(result.Unmet, []string{"open"}) {
		t.Fatalf("result=%+v err=%v", result, err)
	}
}
