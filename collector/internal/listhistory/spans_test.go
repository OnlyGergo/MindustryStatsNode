package listhistory

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestParseListShapes(t *testing.T) {
	v6, err := ParseList([]byte(`[{"address":"mindustry.pl:6000"},{"address":"play.example.com"}]`))
	if err != nil {
		t.Fatal(err)
	}
	if v6[Address{"mindustry.pl", 6000}] != "" || len(v6) != 2 {
		t.Fatalf("v6 parse = %v", v6)
	}
	if _, ok := v6[Address{"play.example.com", 6567}]; !ok {
		t.Fatalf("default port missing: %v", v6)
	}

	v8, err := ParseList([]byte(`[{"name":"[red]Net","address":["1.2.3.4:6567","1.2.3.4:6568"]},{"name":"Other","address":["1.2.3.4:6567"]}]`))
	if err != nil {
		t.Fatal(err)
	}
	if len(v8) != 2 || v8[Address{"1.2.3.4", 6567}] != "[red]Net" {
		t.Fatalf("v8 parse = %v", v8)
	}

	if _, err := ParseList([]byte(`[{"name":`)); err == nil {
		t.Fatal("broken JSON should fail")
	}
}

func day(d int) time.Time { return time.Date(2025, 1, d, 0, 0, 0, 0, time.UTC) }

func TestBuildSpans(t *testing.T) {
	a, b := Address{"a", 1}, Address{"b", 1}
	spans := BuildSpans([]Version{
		{SHA: "1", At: day(1), Addresses: map[Address]string{a: "A"}},
		{SHA: "2", At: day(2), Addresses: map[Address]string{a: "A2", b: "B"}},
		{SHA: "3", At: day(3), Addresses: map[Address]string{b: "B"}},
		{SHA: "4", At: day(4), Addresses: map[Address]string{a: "A", b: "B"}},
		{SHA: "5", At: day(5), Addresses: map[Address]string{}}, // file deleted
	})
	if len(spans) != 3 {
		t.Fatalf("spans = %+v", spans)
	}
	first := spans[0]
	if first.Address != a || !first.AddedAt.Equal(day(1)) || first.RemovedAt == nil ||
		!first.RemovedAt.Equal(day(3)) || first.RemovedCommit != "3" || first.GroupName != "A2" {
		t.Fatalf("first span = %+v", first)
	}
	for _, s := range spans[1:] {
		if s.RemovedAt == nil || !s.RemovedAt.Equal(day(5)) {
			t.Fatalf("every later span closes at the deletion: %+v", s)
		}
	}

	open := BuildSpans([]Version{{SHA: "1", At: day(1), Addresses: map[Address]string{a: "A"}}})
	if len(open) != 1 || open[0].RemovedAt != nil {
		t.Fatalf("still-listed span should stay open: %+v", open)
	}
}

func TestParseSource(t *testing.T) {
	for in, want := range map[string]Source{
		"https://raw.githubusercontent.com/Anuken/MindustryServerList/refs/heads/main/servers_v8.json": {"Anuken", "MindustryServerList", "servers_v8.json"},
		"https://raw.githubusercontent.com/Anuken/Mindustry/master/servers_v7.json":                    {"Anuken", "Mindustry", "servers_v7.json"},
	} {
		got, err := ParseSource(in)
		if err != nil || got != want {
			t.Errorf("ParseSource(%q) = %+v, %v", in, got, err)
		}
	}
	if _, err := ParseSource("https://example.com/list.json"); err == nil {
		t.Error("non-GitHub URL should fail")
	}
}

func TestListSpansOverHTTP(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/repos/o/r/commits"):
			// Newest first, like the API.
			w.Write([]byte(`[
				{"sha":"c3","commit":{"committer":{"date":"2025-01-03T00:00:00Z"}}},
				{"sha":"c2","commit":{"committer":{"date":"2025-01-02T00:00:00Z"}}},
				{"sha":"c1","commit":{"committer":{"date":"2025-01-01T00:00:00Z"}}}
			]`))
		case r.URL.Path == "/o/r/c1/list.json":
			w.Write([]byte(`[{"name":"N","address":["h:1"]}]`))
		case r.URL.Path == "/o/r/c2/list.json":
			w.Write([]byte(`[{"name":`)) // broken: skipped
		case r.URL.Path == "/o/r/c3/list.json":
			http.NotFound(w, r) // deleted
		default:
			t.Errorf("unexpected request %s", r.URL)
		}
	}))
	defer srv.Close()

	client := &Client{HTTP: srv.Client(), APIBase: srv.URL, RawBase: srv.URL}
	spans, err := listSpans(context.Background(), client, Source{"o", "r", "list.json"}, testLogger())
	if err != nil {
		t.Fatal(err)
	}
	if len(spans) != 1 || spans[0].RemovedCommit != "c3" || !spans[0].AddedAt.Equal(day(1)) {
		t.Fatalf("spans = %+v", spans)
	}
}

func testLogger() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }
