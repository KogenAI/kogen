module kogen

go 1.27.2

require (
	github.com/KogenAI/kogen-build v0.0.0-20261211132416-c3e914704d2e
	github.com/KogenAI/kogen-coordinator v0.0.0-20261209010117-37cf8849aacc
	github.com/KogenAI/kogen-executor v0.0.0-20261210154340-52c7379caeb8
	github.com/KogenAI/kogen-loop v0.0.0
	github.com/KogenAI/kogen-review v0.0.0-20261210143541-aea1e9d04def
	github.com/KogenAI/kogen-setup v0.0.0-20261209183644-7899543c2189
	github.com/KogenAI/kogen-shaping v0.0.0-20261211131805-26beaa52728e
	github.com/KogenAI/kogen-verification v0.0.0-20261210212410-05aca22abd46
)

require golang.org/x/text v0.43.0 // indirect

replace github.com/KogenAI/kogen-loop => ./third_party/kogen-loop
