module kogen

go 1.27.2

require (
	github.com/KogenAI/kogen-build v0.0.0-20261204172727-59165b76d770
	github.com/KogenAI/kogen-coordinator v0.0.0-20261202160150-f7d4ab4c9fc1
	github.com/KogenAI/kogen-executor v0.0.0-20261203143043-bf08f6b8cf13
	github.com/KogenAI/kogen-loop v0.0.0
	github.com/KogenAI/kogen-review v0.0.0-20261204072240-79983059b6e7
	github.com/KogenAI/kogen-setup v0.0.0-20261130103318-9188f7e105c0
	github.com/KogenAI/kogen-shaping v0.0.0-20261204173215-c284e0b9c20a
	github.com/KogenAI/kogen-verification v0.0.0-20261204170143-ea1210fb9f79
)

require golang.org/x/text v0.43.0 // indirect

replace github.com/KogenAI/kogen-loop => ./third_party/kogen-loop
