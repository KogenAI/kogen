module kogen

go 1.27.2

require (
	github.com/KogenAI/kogen-build v0.0.0-20261204183215-5e4b938d885d
	github.com/KogenAI/kogen-coordinator v0.0.0-20261204211017-ebfbb1cca93b
	github.com/KogenAI/kogen-executor v0.0.0-20261204221752-a3d29c8fdf35
	github.com/KogenAI/kogen-loop v0.0.0
	github.com/KogenAI/kogen-review v0.0.0-20261204214416-9a7271584b45
	github.com/KogenAI/kogen-setup v0.0.0-20261130103318-9188f7e105c0
	github.com/KogenAI/kogen-shaping v0.0.0-20261204214107-3a291cfae088
	github.com/KogenAI/kogen-verification v0.0.0-20261204170143-ea1210fb9f79
)

require golang.org/x/text v0.43.0 // indirect

replace github.com/KogenAI/kogen-loop => ./third_party/kogen-loop
