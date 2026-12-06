module kogen

go 1.27.2

require (
	github.com/KogenAI/kogen-build v0.0.0-20261205135425-a96912ab6813
	github.com/KogenAI/kogen-coordinator v0.0.0-20261205101943-bfb6cebbf9d5
	github.com/KogenAI/kogen-executor v0.0.0-20261204221752-a3d29c8fdf35
	github.com/KogenAI/kogen-loop v0.0.0
	github.com/KogenAI/kogen-review v0.0.0-20261204235325-5fdf58ecc4f5
	github.com/KogenAI/kogen-setup v0.0.0-20261130103318-9188f7e105c0
	github.com/KogenAI/kogen-shaping v0.0.0-20261206050750-464d8d23d193
	github.com/KogenAI/kogen-verification v0.0.0-20261205094518-76771dae894f
)

require golang.org/x/text v0.43.0 // indirect

replace github.com/KogenAI/kogen-loop => ./third_party/kogen-loop
