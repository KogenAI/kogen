package main

import "strings"

// noninteractiveBuildEnv applies the Build's fixed color defaults (docs/configuration.md):
// FORCE_COLOR is removed (setting it to 0 would trigger Node's conflict warning
// with NO_COLOR), and NO_COLOR is set to 1. All other inherited entries, including
// PATH and both npm progress spellings, pass through unchanged in order.
// An assignment inside a command still wins.
func noninteractiveBuildEnv(env []string) []string {
	out := make([]string, 0, len(env)+1)
	for _, entry := range env {
		key, _, _ := strings.Cut(entry, "=")
		switch key {
		case "FORCE_COLOR", "NO_COLOR":
			continue
		}
		out = append(out, entry)
	}
	return append(out, "NO_COLOR=1")
}
