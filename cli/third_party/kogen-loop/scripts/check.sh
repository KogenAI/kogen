#!/bin/sh

results=$(mktemp -d) || exit 1
trap 'rm -rf "$results"' 0
trap 'exit 1' HUP INT TERM

failed=0
while IFS= read -r command || [ -n "$command" ]; do
	[ -n "$command" ] || continue
	if sh -c "$command" </dev/null >"$results/output" 2>&1; then
		printf 'PASS %s\n' "$command" >>"$results/summary"
	else
		failed=1
		printf '== FAIL %s\n' "$command"
		cat "$results/output"
		if [ -n "$(tail -c 1 "$results/output")" ]; then
			printf '\n'
		fi
		printf 'FAIL %s\n' "$command" >>"$results/summary"
	fi
done <"$1"

printf 'check summary:\n'
if [ -f "$results/summary" ]; then
	cat "$results/summary"
fi
exit "$failed"
