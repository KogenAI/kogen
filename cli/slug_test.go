package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSlugValidation(t *testing.T) {
	for _, raw := range []string{"abc", "a-1", strings.Repeat("a", 47), strings.Repeat("a", 48), strings.Repeat("a", 49), strings.Repeat("long-name-", 10000) + "end"} {
		if err := validateSlug(raw); err != nil {
			t.Errorf("valid slug length %d: %v", len(raw), err)
		}
	}
	for _, tt := range []struct {
		raw, suggestion string
		problems        []string
	}{
		{"", "xxx", []string{"minimum length is 3 characters"}},
		{"ab", "abx", []string{"minimum length is 3 characters"}},
		{"Bad_slug--name", "bad-slug-name", []string{"uppercase 'B' at position 1", "invalid character '_' at position 4", "double dash at position 10"}},
		{"-abc-", "abc", []string{"leading dash at position 1", "trailing dash at position 5"}},
		{"A_", "axx", []string{"minimum length is 3 characters", "uppercase 'A' at position 1", "invalid character '_' at position 2"}},
		{"a/b.c", "a-b-c", []string{"invalid character '/' at position 2", "invalid character '.' at position 4"}},
	} {
		err := validateSlug(tt.raw)
		if err == nil {
			t.Errorf("accepted malformed %q", tt.raw)
			continue
		}
		for _, problem := range append(tt.problems, "Suggestion: "+tt.suggestion+" (not accepted automatically)") {
			if !strings.Contains(err.Error(), problem) {
				t.Errorf("%q missing %q: %v", tt.raw, problem, err)
			}
		}
		if err := validateSlug(tt.suggestion); err != nil {
			t.Errorf("invalid suggestion %q: %v", tt.suggestion, err)
		}
	}
}

func TestSlugSettlement(t *testing.T) {
	project := t.TempDir()
	for _, n := range []int{3, 47, 48, 49, 69, 10000} {
		raw := strings.Repeat("a", n)
		slug, err := settleSlug(project, raw)
		if err != nil {
			t.Fatal(err)
		}
		if len(slug) > 48 || validateSlug(slug) != nil {
			t.Fatalf("invalid settled identity %q", slug)
		}
		if n <= 48 && slug != raw || n > 48 && slug == raw {
			t.Errorf("length %d settled to %q", n, slug)
		}
		again, err := settleSlug(project, raw)
		if err != nil || again != slug {
			t.Errorf("repeat lookup = %q, %v; want %q", again, err, slug)
		}
		byIdentity, err := settleSlug(project, slug)
		if err != nil || byIdentity != slug {
			t.Errorf("settled lookup = %q, %v; want %q", byIdentity, err, slug)
		}
		fresh, err := settleSlug(t.TempDir(), raw)
		if err != nil || fresh != slug {
			t.Errorf("not deterministic: %q, %v; want %q", fresh, err, slug)
		}
	}
	prefix := "kogen-coordinator-reject-dangling-local-configuration-links-for-job-"
	a, err := settleSlug(project, prefix+"a")
	if err != nil {
		t.Fatal(err)
	}
	b, err := settleSlug(project, prefix+"b")
	if err != nil || a == b {
		t.Fatalf("distinct inputs settled to %q and %q: %v", a, b, err)
	}
}

func TestSlugSettlementSkipsOccupiedIdentitiesAndRetainsLookup(t *testing.T) {
	raw := "kogen-coordinator-reject-dangling-local-configuration-links"
	for _, base := range []string{".kogen/intents", ".kogen/local/shaping", ".kogen/local/slug-identities"} {
		t.Run(base, func(t *testing.T) {
			project := t.TempDir()
			occupied := shortenedSlug(raw, 0)
			name := filepath.Join(project, base, occupied)
			if base == ".kogen/local/slug-identities" {
				if err := os.MkdirAll(filepath.Dir(name), 0700); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(name, []byte(raw+"-another"), 0600); err != nil {
					t.Fatal(err)
				}
			} else if err := os.MkdirAll(name, 0700); err != nil {
				t.Fatal(err)
			}
			slug, err := settleSlug(project, raw)
			if err != nil || slug == occupied {
				t.Fatalf("occupied identity selected: %q, %v", slug, err)
			}
			if err := os.RemoveAll(name); err != nil {
				t.Fatal(err)
			}
			again, err := settleSlug(project, raw)
			if err != nil || again != slug {
				t.Fatalf("continuation changed after occupied identity removed: %q, %v; want %q", again, err, slug)
			}
		})
	}
}

func TestPublishedSlugLookupInAnotherCheckout(t *testing.T) {
	raw := strings.Repeat("long-name-", 8) + "end"
	project := t.TempDir()
	slug, err := settleSlug(project, raw)
	if err != nil {
		t.Fatal(err)
	}
	clone := t.TempDir()
	dir := filepath.Join(clone, "features", "steps", ".kogen-slug-identities")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, slug), []byte(raw), 0644); err != nil {
		t.Fatal(err)
	}
	got, err := settleSlug(clone, raw)
	if err != nil || got != slug {
		t.Fatalf("clone lookup = %q, %v; want %q", got, err, slug)
	}
}
