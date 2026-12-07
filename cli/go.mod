module kogen

go 1.27.2

require (
	github.com/KogenAI/kogen-build v0.0.0-20261207081340-8664af5d91e5
	github.com/KogenAI/kogen-coordinator v0.0.0-20261207081109-c38cd6103204
	github.com/KogenAI/kogen-executor v0.0.0-20261207081245-b8004851d456
	github.com/KogenAI/kogen-loop v0.0.0
	github.com/KogenAI/kogen-review v0.0.0-20261207081149-80c8dfd833cd
	github.com/KogenAI/kogen-setup v0.0.0-20261207081219-46612f554847
	github.com/KogenAI/kogen-shaping v0.0.0-20261207121433-881aeb815fdd
	github.com/KogenAI/kogen-verification v0.0.0-20261207081624-307e008fd1f3
)

require golang.org/x/text v0.43.0 // indirect

replace github.com/KogenAI/kogen-loop => ./third_party/kogen-loop
