package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRecheckCustodyDoesNotFollowOtherRecord(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, ".kogen", "local", "shaping", "fixture")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	name := filepath.Join(dir, "events.ndjson")
	other := filepath.Join(t.TempDir(), "events.ndjson")
	if err := os.WriteFile(other, []byte("{}\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(other, name); err != nil {
		t.Fatal(err)
	}
	if localRecheckCustody(root, name) {
		t.Fatal("accepted another checkout's record")
	}
	if err := os.Remove(name); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, []byte("{}\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if !localRecheckCustody(root, name) {
		t.Fatal("rejected local record")
	}
}
