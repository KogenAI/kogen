package main

import (
	"slices"
	"testing"
)

// TestNoninteractiveBuildEnv is the table test of the Build's fixed noninteractive default:
// each of the four variables present, absent and mixed with unrelated entries. FORCE_COLOR is
// removed, NO_COLOR becomes 1, NPM_CONFIG_PROGRESS and npm_config_progress become false, and
// everything else passes through unchanged in order (docs/configuration.md).
func TestNoninteractiveBuildEnv(t *testing.T) {
	t.Parallel()
	defaults := []string{"NO_COLOR=1", "NPM_CONFIG_PROGRESS=false", "npm_config_progress=false"}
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
		{"NPM_CONFIG_PROGRESS present", []string{"NPM_CONFIG_PROGRESS=true"}, defaults},
		{"npm_config_progress present", []string{"npm_config_progress=true"}, defaults},
		{"all four absent among unrelated entries",
			[]string{"PATH=/usr/bin", "CALLER_SENTINEL=keep", "HOME=/tmp/home"},
			with("PATH=/usr/bin", "CALLER_SENTINEL=keep", "HOME=/tmp/home")},
		{"all four present mixed with unrelated entries",
			[]string{"PATH=/usr/bin", "FORCE_COLOR=1", "CALLER_SENTINEL=keep", "NO_COLOR=parent-value", "NPM_CONFIG_PROGRESS=true", "npm_config_progress=true"},
			with("PATH=/usr/bin", "CALLER_SENTINEL=keep")},
		{"duplicate policy entries collapse to the default",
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
