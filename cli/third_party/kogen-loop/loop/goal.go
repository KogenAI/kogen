package loop

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"github.com/KogenAI/kogen-loop/provider"
	"github.com/KogenAI/kogen-loop/tools"
)

type Goal func(ctx context.Context) ([]string, error)

const StuckTool = "stuck"

func StuckDefinition() map[string]any {
	return map[string]any{
		"type": "function", "name": StuckTool,
		"description": "Give one sentence saying why, plus the affected files or scenarios; this is not a way to say the work is done.",
		"parameters": map[string]any{
			"type": "object", "properties": map[string]any{
				"reason":   map[string]any{"type": "string"},
				"affected": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
			}, "required": []any{"reason", "affected"}, "additionalProperties": false,
		}, "strict": false,
	}
}

type Stuck struct {
	Reason   string   `json:"reason"`
	Affected []string `json:"affected"`
}

type GoalOutcome string

const (
	GoalReached   GoalOutcome = "reached"
	GoalStuck     GoalOutcome = "stuck"
	GoalUnchanged GoalOutcome = "unchanged"
)

type GoalResult struct {
	Outcome       GoalOutcome
	Unmet         []string
	Stuck         *Stuck
	Input         []any
	Turns         int
	Conversations int
}

type GoalLoop struct {
	Round     Round
	Requester Requester
	Hooks     Hooks
	Goal      Goal
	Tree      func(ctx context.Context) (string, error)
	Diff      func(ctx context.Context) (string, error)
	Intent    string
	Stronger  *provider.Role
}

func goalFeedback(unmet []string) string {
	var b strings.Builder
	b.WriteString("Goal not reached. Unmet items:")
	for _, item := range unmet {
		b.WriteString("\n- ")
		b.WriteString(item)
	}
	return b.String()
}

func (g *GoalLoop) fresh(ctx context.Context, unmet []string) ([]any, error) {
	diff, err := g.Diff(ctx)
	if err != nil {
		return nil, err
	}
	return []any{map[string]any{"role": "user", "content": g.Intent + "\n\nDiff so far:\n" + diff + "\n\n" + goalFeedback(unmet)}}, nil
}

func (g *GoalLoop) Run(ctx context.Context, input []any) (GoalResult, error) {
	return g.run(ctx, input, nil, "", false)
}

func (g *GoalLoop) Resume(ctx context.Context) (GoalResult, error) {
	if err := ctx.Err(); err != nil {
		return GoalResult{}, err
	}
	unmet, err := g.Goal(ctx)
	if err != nil {
		return GoalResult{}, err
	}
	if len(unmet) == 0 {
		return GoalResult{Outcome: GoalReached}, nil
	}
	tree, err := g.Tree(ctx)
	if err != nil {
		return GoalResult{}, err
	}
	input, err := g.fresh(ctx, unmet)
	if err != nil {
		return GoalResult{}, err
	}
	return g.run(ctx, input, slices.Clone(unmet), tree, true)
}

type goalRequester struct {
	requester Requester
	input     []any
	turns     *int
}

func (r *goalRequester) Request(ctx context.Context, req Request) (*provider.Response, []any, error) {
	if r.input != nil {
		req.Input = r.input
		r.input = nil
	}
	*r.turns++
	return r.requester.Request(ctx, req)
}

func (g *GoalLoop) run(ctx context.Context, input []any, previous []string, tree string, baseline bool) (GoalResult, error) {
	rd := g.Round
	rd.Terminal = []string{StuckTool}
	rd.Definitions = slices.DeleteFunc(slices.Clone(rd.Definitions), func(def any) bool {
		m, ok := def.(map[string]any)
		return ok && m["name"] == FinishTool
	})
	rd.Definitions = append(rd.Definitions, StuckDefinition())
	result := GoalResult{Conversations: 1, Unmet: slices.Clone(previous)}
	unchanged := 0
	strongerUsed := false
	stop := errors.New("goal conversation complete")
	stuckStop := errors.New("goal stuck")
	var stuckCall tools.Call
	rq := &goalRequester{requester: g.Requester, turns: &result.Turns}
	check := func(ctx context.Context, in []any, calls bool) error {
		result.Input = in
		unmet, err := g.Goal(ctx)
		if err != nil {
			return err
		}
		if len(unmet) == 0 {
			result.Outcome, result.Unmet = GoalReached, nil
			return stop
		}
		currentTree, err := g.Tree(ctx)
		if err != nil {
			return err
		}
		if baseline && calls {
			if tree == currentTree && slices.Equal(previous, unmet) {
				unchanged++
			} else {
				unchanged = 0
			}
		}
		baseline, tree, previous = true, currentTree, slices.Clone(unmet)
		result.Unmet = slices.Clone(unmet)
		if calls && unchanged >= 2 {
			if unchanged == 3 && g.Stronger != nil && !strongerUsed {
				rd.Role = *g.Stronger
				strongerUsed = true
			} else if unchanged >= 3 {
				result.Outcome = GoalUnchanged
				return stop
			}
			input, err = g.fresh(ctx, unmet)
			if err != nil {
				return err
			}
			result.Conversations++
			return stop
		}
		feedback := goalFeedback(unmet)
		if unchanged >= 1 {
			feedback += "\nNext open item: " + unmet[0]
		}
		input = append(slices.Clone(in), map[string]any{"role": "user", "content": feedback})
		return nil
	}
	for {
		if err := ctx.Err(); err != nil {
			return GoalResult{}, err
		}
		first := true
		hooks := g.Hooks
		hooks.BeforeRequest = func(ctx context.Context, in []any) error {
			if !first {
				if err := check(ctx, in, true); err != nil {
					return err
				}
				in = input
				rq.input = input
			}
			first = false
			if g.Hooks.BeforeRequest != nil {
				return g.Hooks.BeforeRequest(ctx, in)
			}
			return nil
		}
		hooks.AfterCall = func(ctx context.Context, call tools.Call, out tools.Output, terminal bool, in []any) error {
			if g.Hooks.AfterCall != nil {
				if err := g.Hooks.AfterCall(ctx, call, out, terminal, in); err != nil {
					return err
				}
			}
			if call.Name == StuckTool {
				stuckCall = call
				result.Input = in
				return stuckStop
			}
			return nil
		}
		res, err := Run(ctx, rd, input, rq, hooks)
		if err == stuckStop {
			var stuck Stuck
			if err := json.Unmarshal([]byte(stuckCall.Arguments), &stuck); err != nil {
				return GoalResult{}, err
			}
			result.Outcome, result.Stuck = GoalStuck, &stuck
			return result, nil
		}
		if err != nil && err != stop {
			return GoalResult{}, err
		}
		if err == stop {
			if result.Outcome != "" {
				return result, nil
			}
			continue
		}
		result.Input = res.Input
		if res.Terminal != nil && res.Terminal.Name == StuckTool {
			var stuck Stuck
			if err := json.Unmarshal([]byte(res.Terminal.Arguments), &stuck); err != nil {
				return GoalResult{}, err
			}
			result.Outcome, result.Stuck = GoalStuck, &stuck
			return result, nil
		}
		calls := len(tools.Calls(res.Response.Items)) > 0
		if err := check(ctx, res.Input, calls); err != nil {
			if err != stop {
				return GoalResult{}, err
			}
			if result.Outcome != "" {
				return result, nil
			}
		}
	}
}
