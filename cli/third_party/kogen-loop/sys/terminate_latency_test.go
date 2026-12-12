package sys

import (
	"bufio"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestTerminateEndsPromptlyWhenTheGroupExitsOnSIGTERM(t *testing.T) {
	const runs = 5
	took := make([]time.Duration, 0, runs)
	for i := 0; i < runs; i++ {
		cmd := exec.Command("/bin/sh", "-c", "sleep 30 >/dev/null & sleep 30 >/dev/null & echo ready; wait")
		cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
		out, err := cmd.StdoutPipe()
		if err != nil {
			t.Fatal(err)
		}
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		pgid := cmd.Process.Pid
		if line, err := bufio.NewReader(out).ReadString('\n'); err != nil || line != "ready\n" {
			syscall.Kill(-pgid, syscall.SIGKILL)
			t.Fatalf("group did not start: %q %v", line, err)
		}
		reaped := make(chan struct{})
		go func() { cmd.Wait(); close(reaped) }()
		start := time.Now()
		Terminate([]int{pgid})
		took = append(took, time.Since(start))
		// An unreaped leader keeps the group visible to kill (EPERM on macOS), so let the parent reap it first.
		select {
		case <-reaped:
		case <-time.After(5 * time.Second):
			t.Fatalf("group %d leader was not reaped after Terminate", pgid)
		}
		if gone, err := latencyGroupGone(pgid); !gone {
			t.Fatalf("group %d is not gone after Terminate: %v", pgid, err)
		}
	}
	sort.Slice(took, func(i, j int) bool { return took[i] < took[j] })
	if median := took[runs/2]; median >= 50*time.Millisecond {
		t.Errorf("median Terminate took %v, want under 50ms (%v)", median, took)
	}
}

// latencyGroupGone also accepts groups containing only exiting or zombie members,
// which can transiently keep kill reporting success or EPERM. Without /proc,
// only ESRCH establishes that the group is gone.
func latencyGroupGone(pgid int) (bool, error) {
	err := syscall.Kill(-pgid, 0)
	if err == syscall.ESRCH {
		return true, err
	}
	entries, rerr := os.ReadDir("/proc")
	if rerr != nil {
		return false, err
	}
	members := 0
	for _, entry := range entries {
		if _, perr := strconv.Atoi(entry.Name()); perr != nil {
			continue
		}
		b, rerr := os.ReadFile(filepath.Join("/proc", entry.Name(), "stat"))
		if rerr != nil {
			continue
		}
		// The command name may contain closing parentheses; state and pgrp
		// are the first and third fields after the last closing parenthesis.
		s := string(b)
		fields := strings.Fields(s[strings.LastIndex(s, ")")+1:])
		if len(fields) < 3 {
			continue
		}
		group, perr := strconv.Atoi(fields[2])
		if perr != nil || group != pgid {
			continue
		}
		if state := fields[0]; state != "Z" && state != "X" && state != "x" {
			return false, err
		}
		members++
	}
	return members > 0, err
}

func TestBackoffKeepsSleepingTheCapAfterManySteps(t *testing.T) {
	const most = time.Millisecond
	var b backoff
	for i := 1; i <= 100; i++ {
		start := time.Now()
		b.sleep(most, time.Time{})
		if took := time.Since(start); i > 1 && took < most {
			t.Fatalf("sleep %d took %v, want the %v cap", i, took, most)
		}
	}
}
