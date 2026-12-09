module kogen

go 1.27.2

require (
	github.com/KogenAI/kogen-build v0.0.0-20261209054955-c6f88bad7451
	github.com/KogenAI/kogen-coordinator v0.0.0-20261209010117-37cf8849aacc
	github.com/KogenAI/kogen-executor v0.0.0-20261209053803-058fca9f174d
	github.com/KogenAI/kogen-loop v0.0.0
	github.com/KogenAI/kogen-review v0.0.0-20261209004521-272b2e19894f
	github.com/KogenAI/kogen-setup v0.0.0-20261209172421-3b7d1344a5a8
	github.com/KogenAI/kogen-shaping v0.0.0-20261209071458-dda6256dedb0
	github.com/KogenAI/kogen-verification v0.0.0-20261209054437-fe6fb48b8426
)

require golang.org/x/text v0.43.0 // indirect

replace github.com/KogenAI/kogen-loop => ./third_party/kogen-loop
