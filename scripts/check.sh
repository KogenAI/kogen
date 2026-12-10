#!/bin/sh
# Read the scalar run values in commands.checks without a YAML dependency.
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' 0
trap 'exit 1' HUP INT TERM

awk -v dir="$work" '
function utf8(n) {
    if (n < 128) return sprintf("%c", n)
    if (n < 2048) return sprintf("%c%c", 192 + int(n / 64), 128 + n % 64)
    if (n < 65536) return sprintf("%c%c%c", 224 + int(n / 4096), 128 + int(n / 64) % 64, 128 + n % 64)
    return sprintf("%c%c%c%c", 240 + int(n / 262144), 128 + int(n / 4096) % 64, 128 + int(n / 64) % 64, 128 + n % 64)
}
function scalar(s,    quote,out,i,c,e,digits,n,j) {
    sub(/[ \t\r]+$/, "", s)
    quote = substr(s, 1, 1)
    if (quote == "\047") {
        out = ""
        for (i = 2; i <= length(s); i++) {
            c = substr(s, i, 1)
            if (c == quote) {
                if (substr(s, i + 1, 1) != quote) break
                i++
            }
            out = out c
        }
        return out
    }
    if (quote != "\042") {
        sub(/[ \t]+#.*/, "", s)
        return s
    }
    out = ""
    for (i = 2; i <= length(s); i++) {
        c = substr(s, i, 1)
        if (c == quote) break
        if (c == "\\") {
            e = substr(s, ++i, 1)
            if (e == "x" || e == "u" || e == "U") {
                digits = (e == "x" ? 2 : (e == "u" ? 4 : 8))
                n = 0
                for (j = 0; j < digits; j++)
                    n = n * 16 + index("0123456789abcdef", tolower(substr(s, ++i, 1))) - 1
                c = utf8(n)
            } else if (e == "n") c = "\n"
            else if (e == "r") c = "\r"
            else if (e == "t" || e == "\t") c = "\t"
            else if (e == "0") c = sprintf("%c", 0)
            else if (e == "a") c = sprintf("%c", 7)
            else if (e == "b") c = sprintf("%c", 8)
            else if (e == "v") c = sprintf("%c", 11)
            else if (e == "f") c = sprintf("%c", 12)
            else if (e == "e") c = sprintf("%c", 27)
            else if (e == "N") c = utf8(133)
            else if (e == "_") c = utf8(160)
            else if (e == "L") c = utf8(8232)
            else if (e == "P") c = utf8(8233)
            else c = e
        }
        out = out c
    }
    return out
}
/^commands:[ \t]*(#.*)?$/ { commands = 1; next }
commands && /^[^ \t#]/ { commands = 0; checks = 0 }
commands && /^  checks:[ \t]*(#.*)?$/ { checks = 1; next }
checks && /^  [^ \t#]/ { checks = 0 }
checks && /^      run:[ \t]*/ {
    sub(/^      run:[ \t]*/, "")
    file = dir "/command-" ++count
    printf "%s", scalar($0) > file
    close(file)
}
END { print count + 0 > (dir "/count") }
' .kogen/project.yaml

failed=0
i=1
count=$(cat "$work/count")
while [ "$i" -le "$count" ]; do
    # The sentinel preserves trailing newlines in an unquoted scalar value.
    command=$(cat "$work/command-$i"; printf '.')
    command=${command%.}
    if sh -c "$command" > "$work/output" 2>&1; then
        printf 'PASS %s\n' "$command" >> "$work/summary"
    else
        failed=1
        printf 'FAIL %s\n' "$command" >> "$work/summary"
        printf '== FAIL %s\n' "$command"
        cat "$work/output"
        if [ -s "$work/output" ] && [ "$(tail -c 1 "$work/output" | wc -l)" -eq 0 ]; then
            printf '\n'
        fi
    fi
    i=$((i + 1))
done
printf 'check summary:\n'
if [ -f "$work/summary" ]; then cat "$work/summary"; fi
exit "$failed"
