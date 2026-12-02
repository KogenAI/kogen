package main

import (
	"slices"
	"testing"
)

// TestNoninteractiveBuildEnv checks that the fixed color defaults leave
// inherited entries, including both npm progress spellings, unchanged in order.
func TestNoninteractiveBuildEnv(t *testing.T) {
	t.Parallel()
	defaults := []string{"NO_COLOR=1"}
	with := func(base ...string) []string { return append(slices.Clone(base), defaults...) }
	for _, c := range []struct {
		name string
		in   []string
		want []string
	}{
		{"empty environment", nil, defaults},
		{"FORCE_COLOR present", []string{"FORCE_COLOR=1"}, defaults},
		{"FORCE_COLOR present with empty value", []string{"FORCE_COLOR="}, defaults},
		{"NO_COLOR present", []string{"NO_COLOR=parent-value"}, defaults},
		{"NPM_CONFIG_PROGRESS present", []string{"NPM_CONFIG_PROGRESS=true"}, with("NPM_CONFIG_PROGRESS=true")},
		{"npm_config_progress present", []string{"npm_config_progress="}, with("npm_config_progress=")},
		{"color and progress keys absent among unrelated entries",
			[]string{"PATH=/usr/bin", "CALLER_SENTINEL=keep", "HOME=/tmp/home"},
			with("PATH=/usr/bin", "CALLER_SENTINEL=keep", "HOME=/tmp/home")},
		{"color and progress keys present mixed with unrelated entries",
			[]string{"PATH=/usr/bin", "FORCE_COLOR=1", "NPM_CONFIG_PROGRESS=parent-upper", "CALLER_SENTINEL=keep", "NO_COLOR=parent-value", "npm_config_progress=parent-lower"},
			with("PATH=/usr/bin", "NPM_CONFIG_PROGRESS=parent-upper", "CALLER_SENTINEL=keep", "npm_config_progress=parent-lower")},
		{"duplicate color entries collapse to the default",
			[]string{"NO_COLOR=a", "FORCE_COLOR=1", "NO_COLOR=b", "FORCE_COLOR=2"},
			defaults},
	} {
		t.Run(c.name, func(t *testing.T) {
			got := noninteractiveBuildEnv(c.in)
			if !slices.Equal(got, c.want) {
				t.Fatalf("noninteractiveBuildEnv(%q) = %q, want %q", c.in, got, c.want)
			}
		})
	}
}
