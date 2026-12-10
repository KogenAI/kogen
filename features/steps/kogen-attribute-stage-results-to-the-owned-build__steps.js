const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Given, When, Then } = require('@cucumber/cucumber');

const P = 'kogen-attribute-stage-results-to-the-owned-build: ';
const root = process.cwd();

// A scratch Go test, injected into package main through a go test overlay so that the checkout is
// not touched. It starts two real processes of the test binary; each runs withResult for a Build
// invocation, creates its own runs entry (invocation A also creates the unrelated one), waits until
// the other entry exists, prints its Build line the way the Build prints it and exits. The parent
// collects the build.json each wrote.
const PROBE = String.raw`package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type kogenAccRun struct {
	ID     string
	Commit string
}

type kogenAccConfig struct {
	Rounds    int
	A         kogenAccRun
	B         kogenAccRun
	Unrelated kogenAccRun
}

func kogenAccWriteRun(t *testing.T, project string, r kogenAccRun, outcome string) {
	dir := filepath.Join(project, ".kogen", "local", "runs", r.ID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	rec := map[string]any{"build": r.ID, "outcome": outcome}
	if r.Commit != "" {
		rec["commit"] = r.Commit
	}
	data, _ := json.Marshal(rec)
	if err := os.WriteFile(filepath.Join(dir, "result.json"), data, 0o644); err != nil {
		t.Fatal(err)
	}
}

func kogenAccWait(t *testing.T, path string) {
	for end := time.Now().Add(30 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if _, err := os.Stat(path); err == nil {
			return
		}
	}
	t.Fatalf("timed out waiting for %s", path)
}

// One interleaved invocation: it creates its own runs entry, waits until the other
// invocation's entry exists too, then prints its Build line the way the Build does.
func kogenAccInvocation(t *testing.T, role string, cfg kogenAccConfig) {
	project, slug, gate := os.Getenv("KOGEN_ACC_PROJECT"), os.Getenv("KOGEN_ACC_SLUG"), os.Getenv("KOGEN_ACC_GATE")
	inv := &invocation{command: "build", slug: slug}
	code := withResult(inv, project, func() int {
		out := seenWriter{io.Discard}
		own, outcome := cfg.A, "landed"
		if role == "b" {
			own, outcome = cfg.B, "no_progress"
		}
		kogenAccWriteRun(t, project, own, outcome)
		if role == "a" {
			kogenAccWriteRun(t, project, cfg.Unrelated, "landed")
		}
		os.WriteFile(filepath.Join(gate, "ready-"+role), nil, 0o644)
		kogenAccWait(t, filepath.Join(gate, "ready-"+map[string]string{"a": "b", "b": "a"}[role]))
		if role == "a" {
			fmt.Fprintf(out, "landed %s %s (Build %s)\n", slug, own.Commit[:8], own.ID)
			fmt.Fprintf(out, "  checks: tests passed\n")
			return 0
		}
		fmt.Fprintf(out, "failed %s: no_progress (Build %s)\n", slug, own.ID)
		return 1
	})
	want := map[string]int{"a": 0, "b": 1}[role]
	if code != want {
		t.Fatalf("invocation %s exit %d, want %d", role, code, want)
	}
}

func TestKogenAcceptanceStageAttributionProbe(t *testing.T) {
	var cfg kogenAccConfig
	if err := json.Unmarshal([]byte(os.Getenv("KOGEN_ACC_CONFIG")), &cfg); err != nil {
		t.Fatal(err)
	}
	if role := os.Getenv("KOGEN_ACC_ROLE"); role != "" {
		kogenAccInvocation(t, role, cfg)
		return
	}
	out := os.Getenv("KOGEN_ACC_OUT")
	var rounds []map[string]any
	for i := 0; i < cfg.Rounds; i++ {
		project, gate := t.TempDir(), t.TempDir()
		var cmds []*exec.Cmd
		for _, role := range []string{"a", "b"} {
			cmd := exec.Command(os.Args[0], "-test.run=^TestKogenAcceptanceStageAttributionProbe$", "-test.count=1")
			cmd.Env = append(os.Environ(), "KOGEN_ACC_ROLE="+role, "KOGEN_ACC_PROJECT="+project, "KOGEN_ACC_GATE="+gate,
				"KOGEN_ACC_SLUG=slug-"+role)
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			cmds = append(cmds, cmd)
		}
		for _, cmd := range cmds {
			if err := cmd.Wait(); err != nil {
				t.Fatalf("an invocation failed: %v", err)
			}
		}
		round := map[string]any{}
		for _, role := range []string{"a", "b"} {
			raw, err := os.ReadFile(filepath.Join(project, ".kogen", "local", "results", "slug-"+role, "build.json"))
			if err != nil {
				t.Fatalf("no build result for %s: %v", role, err)
			}
			var m map[string]any
			if err := json.Unmarshal(raw, &m); err != nil {
				t.Fatalf("bad result %s: %v", strings.TrimSpace(string(raw)), err)
			}
			round[role] = m
		}
		rounds = append(rounds, round)
	}
	data, _ := json.Marshal(rounds)
	if err := os.WriteFile(out, data, 0o644); err != nil {
		t.Fatal(err)
	}
}
`;

function probe(config, rounds) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-attribution-'));
  try {
    const testFile = path.join(tmp, 'probe_test.go');
    fs.writeFileSync(testFile, PROBE);
    const overlay = path.join(tmp, 'overlay.json');
    fs.writeFileSync(overlay, JSON.stringify({ Replace: { [path.join(root, 'cli', 'zz_kogen_acceptance_stage_attribution_test.go')]: testFile } }));
    const out = path.join(tmp, 'out.json');
    const r = spawnSync('go', ['test', `-overlay=${overlay}`, '-count=1', '-vet=off', '-run', '^TestKogenAcceptanceStageAttributionProbe$', '.'], {
      cwd: path.join(root, 'cli'), encoding: 'utf8', timeout: 100000,
      env: { ...process.env, KOGEN_ACC_OUT: out, KOGEN_ACC_CONFIG: JSON.stringify({ rounds, ...config }) },
    });
    assert.equal(r.status, 0, `go test (stage attribution probe) failed: ${r.stdout}${r.stderr}`);
    return JSON.parse(fs.readFileSync(out, 'utf8'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

Given(P + 'two Build invocations share one project with an unrelated runs entry:', function (table) {
  const by = {};
  for (const row of table.hashes()) by[row.entry] = { id: row['run id'], commit: row.commit === '-' ? '' : row.commit };
  assert.ok(by.A && by.B && by.unrelated, `the table must name A, B and unrelated: ${JSON.stringify(by)}`);
  this.attribution = { a: by.A, b: by.B, unrelated: by.unrelated };
});

When(P + 'both invocations finish after both of their runs entries exist, in {int} fresh projects', { timeout: 115000 }, function (rounds) {
  this.rounds = probe(this.attribution, rounds);
  assert.equal(this.rounds.length, rounds);
});

function results(world, name) {
  return world.rounds.map(round => round[name.toLowerCase()]);
}

Then(P + 'invocation {string} wrote build_id {string} and commit {string} in every project', function (name, id, commit) {
  for (const r of results(this, name)) {
    assert.equal(r.build_id, id, `build_id of ${name}: ${JSON.stringify(r)}`);
    assert.equal(r.commit, commit, `commit of ${name}: ${JSON.stringify(r)}`);
  }
});

Then(P + 'invocation {string} wrote build_id {string} and no commit in every project', function (name, id) {
  for (const r of results(this, name)) {
    assert.equal(r.build_id, id, `build_id of ${name}: ${JSON.stringify(r)}`);
    assert.equal(r.commit, undefined, `commit of ${name}: ${JSON.stringify(r)}`);
  }
});

Then(P + 'no result names the unrelated run {string} or its commit {string}', function (id, commit) {
  const text = JSON.stringify(this.rounds);
  assert.ok(!text.includes(id), `a result names ${id}: ${text}`);
  assert.ok(!text.includes(commit), `a result carries ${commit}: ${text}`);
});

Given(P + 'the Go sources of the command line package', function () {
  assert.ok(fs.existsSync(path.join(root, 'cli', 'result.go')), 'cli/result.go is missing');
});

When(P + 'the formatting, build and stage result checks of the project run', { timeout: 115000 }, function () {
  const cli = path.join(root, 'cli');
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: cli, encoding: 'utf8', timeout: 100000 });
  this.fmt = run('gofmt', ['-l', '.']);
  this.build = run('go', ['build', './...']);
  this.test = run('go', ['test', '-count=1', '-run', '^TestIntentStageResultFiles$', '.']);
});

Then(P + 'every one of those checks passes', function () {
  assert.equal(this.fmt.status, 0, `gofmt -l failed: ${this.fmt.stderr}`);
  assert.equal(this.fmt.stdout.trim(), '', `gofmt -l lists unformatted files: ${this.fmt.stdout}`);
  assert.equal(this.build.status, 0, `go build ./... failed: ${this.build.stdout}${this.build.stderr}`);
  assert.equal(this.test.status, 0, `go test TestIntentStageResultFiles failed: ${this.test.stdout}${this.test.stderr}`);
  assert.match(this.test.stdout, /^ok\s+kogen\s/m, `go test TestIntentStageResultFiles did not report ok: ${this.test.stdout}`);
  assert.ok(!this.test.stdout.includes('no tests to run'), `TestIntentStageResultFiles did not run: ${this.test.stdout}`);
});
