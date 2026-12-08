module kogen

go 1.27.2

require (
	github.com/KogenAI/kogen-build v0.0.0-20261208221631-440f123366ac
	github.com/KogenAI/kogen-coordinator v0.0.0-20261208222025-2ee2860a6c41
	github.com/KogenAI/kogen-executor v0.0.0-20261208184157-d21b16f42aae
	github.com/KogenAI/kogen-loop v0.0.0
	github.com/KogenAI/kogen-review v0.0.0-20261208215124-31b5b6b5fc13
	github.com/KogenAI/kogen-setup v0.0.0-20261208221159-555d82cc2c3e
	github.com/KogenAI/kogen-shaping v0.0.0-20261208201342-f357d4b5806f
	github.com/KogenAI/kogen-verification v0.0.0-20261208141238-d813db86f498
)

require golang.org/x/text v0.43.0 // indirect

replace github.com/KogenAI/kogen-loop => ./third_party/kogen-loop
