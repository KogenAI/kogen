module kogen

go 1.27.2

require (
	github.com/KogenAI/kogen-build v0.0.0-20261209010223-185f886a2653
	github.com/KogenAI/kogen-coordinator v0.0.0-20261209010117-37cf8849aacc
	github.com/KogenAI/kogen-executor v0.0.0-20261208184157-d21b16f42aae
	github.com/KogenAI/kogen-loop v0.0.0
	github.com/KogenAI/kogen-review v0.0.0-20261209004521-272b2e19894f
	github.com/KogenAI/kogen-setup v0.0.0-20261209002131-c0eeacd405c2
	github.com/KogenAI/kogen-shaping v0.0.0-20261209003508-43d10f525f1e
	github.com/KogenAI/kogen-verification v0.0.0-20261208141238-d813db86f498
)

require golang.org/x/text v0.43.0 // indirect

replace github.com/KogenAI/kogen-loop => ./third_party/kogen-loop
