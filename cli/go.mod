module kogen

go 1.27.2

require (
	github.com/KogenAI/kogen-build v0.0.0-20261208191736-c3f593d70d31
	github.com/KogenAI/kogen-coordinator v0.0.0-20261208212640-37dd4ddc0079
	github.com/KogenAI/kogen-executor v0.0.0-20261207081245-b8004851d456
	github.com/KogenAI/kogen-loop v0.0.0
	github.com/KogenAI/kogen-review v0.0.0-20261208212220-7afb279beac7
	github.com/KogenAI/kogen-setup v0.0.0-20261208212706-3350b0e4431b
	github.com/KogenAI/kogen-shaping v0.0.0-20261208201342-f357d4b5806f
	github.com/KogenAI/kogen-verification v0.0.0-20261208141238-d813db86f498
)

require golang.org/x/text v0.43.0 // indirect

replace github.com/KogenAI/kogen-loop => ./third_party/kogen-loop
