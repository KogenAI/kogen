package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"

	"github.com/KogenAI/kogen-build/build"
	"github.com/KogenAI/kogen-coordinator/project"
	"github.com/KogenAI/kogen-executor/executor"
	"github.com/KogenAI/kogen-loop/provider"
	"github.com/KogenAI/kogen-loop/sys"
	"github.com/KogenAI/kogen-setup/setup"
	"github.com/KogenAI/kogen-shaping/shape"
	"github.com/KogenAI/kogen-verification/verify"
	"kogen/internal/claudecode"
)

// engineJob is an Intent command or init after the command line and the caller's files were
// checked: the project, the request text and where it came from, the Build's diagnostic data.
type engineJob struct {
	output      string // intent recover --output
	inv         *invocation
	root        string // the installation root
	project     string
	request     string
	requestPath string // empty when the request came from stdin
	diagnostic  *build.Diagnostic
}

// externalExecutor is the program's external build executors (docs/executor-contract.md):
// Claude Code, Kogen's own pinned runtime on the saved token, with this binary's hidden hook subcommand as its
// write-prevention hook. Any other executor name is refused when the configuration is read.
func externalExecutor(role project.Role) (executor.Executor, error) {
	if role.Executor != project.ExecutorClaudeCode {
		return nil, executor.Fail(executor.ReasonUnavailable, "executor "+role.Executor+" is not available in this program")
	}
	exe, err := os.Executable()
	if err != nil {
		return nil, executor.Fail(executor.ReasonUnavailable, "cannot locate this program for the executor hooks: "+err.Error())
	}
	home, _ := os.UserHomeDir()
	token, _ := provider.ClaudeCodeToken(home)
	return claudecode.New(claudecode.Options{Home: home, HookCommand: []string{exe, claudecode.HookSubcommand}, Token: token}), nil
}

// runEngine runs the Intent commands and init and returns the exit code.
func runEngine(job engineJob) int {
	inv := job.inv
	s := sys.New()
	s.Debug("kogen " + inv.command + " in " + s.Cwd)
	stop := s.WatchSignals()
	defer stop()
	// Nothing a command started outlives the invocation: stop every command group (LOOP-5).
	defer func() { sys.Terminate(s.Groups()) }()
	tools := verify.ToolsFromInstall(job.root)
	client := provider.NewClient(versionLine(job.root))
	var code int
	var err error
	if inv.command == "build" || inv.command == "resume" || inv.command == "resume-corrected" {
		// The Build's commands run with one fixed noninteractive default (docs/configuration.md).
		s.Env = noninteractiveBuildEnv(s.Env)
		before := runResults(job.project)
		defer func() { stampClaudeCode(job.project, before) }()
	}
	switch inv.command {
	case "init":
		code, err = setup.Init(s.Context(), s, setup.InitInput{Client: client, Tools: tools})
		if err == nil && code == 0 {
			printReadiness(s, job.root, s.Cwd)
		}
	case "shape":
		code, err = shape.Shape(s.Context(), s, shape.ShapeInput{Project: job.project, Slug: inv.slug,
			Request: job.request, RequestPath: job.requestPath, Tools: tools, InstallRoot: job.root, Client: client, External: externalExecutor})
	case "refine":
		code, err = shape.Refine(s.Context(), s, shape.RefineInput{Project: job.project, Slug: inv.slug, Hash: inv.hash,
			Request: job.request, RequestPath: job.requestPath, Tools: tools, InstallRoot: job.root, Client: client, External: externalExecutor})
	case "approve":
		code, err = shape.Approve(s.Context(), s, shape.ApproveInput{Project: job.project, Slug: inv.slug,
			Hash: inv.hash, By: inv.by, Tools: tools})
	case "build":
		code, err = build.Build(s.Context(), s, build.Input{Deps: build.Deps{Client: client, Tools: tools, External: externalExecutor},
			Project: job.project, Slug: inv.slug, Context: job.diagnostic})
	case "resume":
		code, err = build.Resume(s.Context(), s, build.ResumeInput{Deps: build.Deps{Client: client, Tools: tools, External: externalExecutor},
			Project: job.project, ID: inv.slug})
	case "recover":
		code, err = build.Recover(s.Context(), s, build.RecoverInput{Project: job.project, ID: inv.slug, Output: job.output})
	case "resume-corrected":
		in := build.ResumeInput{Deps: build.Deps{Client: client, Tools: tools, External: externalExecutor},
			Project: job.project, ID: inv.slug}
		var plan build.CorrectionPlan
		plan, err = in.PrepareCorrection(s.Context(), s)
		if err == nil {
			canonical, _ := json.Marshal(plan)
			digest := fmt.Sprintf("%x", sha256.Sum256(canonical))
			switch {
			case inv.hash == "":
				// The read-only observe form: the plan as one indented JSON object and its
				// digest as one token outside it. The digest is the SHA-256 of the canonical
				// JSON of the plan (json.Marshal), so a repeat on unchanged state prints it again.
				indented, _ := json.MarshalIndent(plan, "", "  ")
				fmt.Printf("%s\nplan sha256: %s\n", indented, digest)
			case inv.hash != digest:
				err = sys.Fail("candidate", "resume_refused", "Build "+inv.slug+": <plan-sha256> does not match the prepared correction plan; run kogen intent resume-corrected "+inv.slug+" again and use the digest it prints", 1)
			default:
				code, err = in.ExecuteCorrection(s.Context(), s, plan)
			}
		}
	}
	if err != nil {
		// A cancellation that surfaces after the caller interrupted is that interrupt: exit
		// 130/143/129, never an internal error (CLI-5).
		if ie := s.Err(); ie != nil && errors.Is(err, context.Canceled) {
			err = ie
		}
		if inv.command == "resume-corrected" {
			return exitForPrefix(err, "kogen: ")
		}
		return exitFor(err)
	}
	return code
}
