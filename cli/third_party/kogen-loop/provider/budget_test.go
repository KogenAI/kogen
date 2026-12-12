package provider

import (
	"testing"

	"github.com/KogenAI/kogen-loop/sys"
)

func TestRequestBudgetDefaultInputCeiling(t *testing.T) {
	t.Parallel()
	for _, n := range []int{1638399, 1638400, 1638401} {
		b, err := NewRequestBudget(RequestBudgetLimits{MaxInputBytes: n}, 0, nil)
		if n <= 1638400 {
			if err != nil {
				t.Fatalf("%d bytes: %v", n, err)
			}
			if got := b.Snapshot().MaxInputBytes; got != n {
				t.Fatalf("limit = %d, want %d", got, n)
			}
			continue
		}
		se, ok := sys.AsError(err)
		if b != nil || !ok || se.Class != "validation" || se.Reason != "invalid_request_budget" || se.Exit != 2 || se.Detail != "MaxInputBytes must not exceed 1638400" {
			t.Fatalf("over default: budget %v, error %v", b, err)
		}
	}
}
