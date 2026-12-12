package loop

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/KogenAI/kogen-loop/provider"
	"github.com/KogenAI/kogen-loop/sys"
)

func TestStageBudgetRefusalNamesLimitAndValue(t *testing.T) {
	for _, tc := range []struct {
		name, reason, limit, value string
		limits                     provider.RequestBudgetLimits
		reserved                   int
	}{
		{"deadline1", "request_budget_deadline", "deadline", "2020-04-05T06:07:08Z", provider.RequestBudgetLimits{Deadline: time.Date(2020, 4, 5, 6, 7, 8, 0, time.UTC)}, 0},
		{"deadline2", "request_budget_deadline", "deadline", "2021-08-09T10:11:12Z", provider.RequestBudgetLimits{Deadline: time.Date(2021, 8, 9, 10, 11, 12, 0, time.UTC)}, 0},
		{"input1", "request_budget_input_limit", "bytes", "17", provider.RequestBudgetLimits{MaxInputBytes: 17}, 0},
		{"input2", "request_budget_input_limit", "bytes", "29", provider.RequestBudgetLimits{MaxInputBytes: 29}, 0},
		{"requests1", "request_budget_exhausted", "requests", "3", provider.RequestBudgetLimits{MaxRequests: 3}, 3},
		{"requests2", "request_budget_exhausted", "requests", "7", provider.RequestBudgetLimits{MaxRequests: 7}, 7},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d, r, p, _ := rbSetup(t, "fixture-model")
			d.Client.Now = func() time.Time { return time.Date(2022, 1, 1, 0, 0, 0, 0, time.UTC) }
			b, err := provider.NewRequestBudget(tc.limits, tc.reserved, nil)
			if err != nil {
				t.Fatal(err)
			}
			d.Budget = b
			r.Input = []any{map[string]any{"role": "user", "content": "do it"}}
			_, _, err = d.Request(context.Background(), r)
			se, ok := sys.AsError(err)
			if !ok || se.Class != "provider" || se.Reason != tc.reason || se.Exit != 4 {
				t.Fatalf("error = %v", err)
			}
			if !strings.Contains(se.Detail, tc.limit) || !strings.Contains(se.Detail, tc.value) {
				t.Errorf("detail = %q; want limit %q and value %q", se.Detail, tc.limit, tc.value)
			}
			if len(p.requests()) != 0 || b.Snapshot().Reserved != tc.reserved {
				t.Errorf("dispatched %d requests; reserved = %d", len(p.requests()), b.Snapshot().Reserved)
			}
		})
	}
}
