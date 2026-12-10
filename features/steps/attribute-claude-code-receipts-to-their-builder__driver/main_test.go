package main

import (
 "encoding/json"
 "fmt"
 "os"
 "os/exec"
 "path/filepath"
 "strings"
 "testing"

 "github.com/KogenAI/kogen-coordinator/project"
)

// This driver is compiled into package main through a Go overlay. It never replaces
// product code: the invocation goes through the real engine dispatch and builder.
func TestAttributeReceiptDriver(t *testing.T) {
 root := os.Getenv("ATTRIBUTE_RECEIPT_PROJECT")
 if root == "" { t.Fatal("ATTRIBUTE_RECEIPT_PROJECT is required") }
 if os.Getenv("ATTRIBUTE_RECEIPT_MODE") == "approve" {
  cfg, err := project.LoadConfig(root); if err != nil { t.Fatal(err) }
  baseline, err := project.Baseline(root, "fixture", cfg); if err != nil { t.Fatal(err) }
  cmd := exec.Command("git", "rev-parse", "HEAD"); cmd.Dir = root
  head, err := cmd.Output(); if err != nil { t.Fatal(err) }
  err = project.WriteApproval(root, project.Approval{Slug:"fixture", SHA256:project.Hash(root, baseline), Base:strings.TrimSpace(string(head)), Approver:"Receipt Fixture <receipt@example.invalid>", ApprovedAt:"2026-10-22T00:00:00Z"})
  if err != nil { t.Fatal(err) }
  return
 }
 code := runEngine(engineJob{inv:&invocation{command:"build", slug:"fixture"}, project:root, root:os.Getenv("ATTRIBUTE_RECEIPT_INSTALL")})
 // Keep engine's status separate from the Go test harness's status.
 data, _ := json.Marshal(map[string]any{"code":code})
 if err := os.WriteFile(filepath.Join(os.Getenv("ATTRIBUTE_RECEIPT_STATE"), "engine.json"), data, 0600); err != nil { t.Fatal(err) }
 fmt.Println("receipt engine completed")
}
