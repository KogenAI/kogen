package main

import "strings"

// noninteractiveBuildEnv applies the Build's one fixed noninteractive default
// (docs/configuration.md) to the environment Kogen inherited: FORCE_COLOR is removed (setting
// it to 0 would trigger Node's conflict warning with NO_COLOR), NO_COLOR is 1, and
// NPM_CONFIG_PROGRESS and npm_config_progress are false, whatever the parent sets. Every other
// entry, including PATH, passes through unchanged in order. An assignment inside a command
// itself still wins: the runner appends per-command Env entries after this base.
func noninteractiveBuildEnv(env []string) []string {
	out := make([]string, 0, len(env)+3)
	for _, entry := range env {
		key, _, _ := strings.Cut(entry, "=")
		switch key {
		case "FORCE_COLOR", "NO_COLOR", "NPM_CONFIG_PROGRESS", "npm_config_progress":
			continue
		}
		out = append(out, entry)
	}
	return append(out, "NO_COLOR=1", "NPM_CONFIG_PROGRESS=false", "npm_config_progress=false")
}
