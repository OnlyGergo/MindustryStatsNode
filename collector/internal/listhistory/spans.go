// Package listhistory rebuilds serverlist_presence from the git history of the
// server list files, so a server's "added to the list" and "removed from the
// list" dates are the commit dates, including servers that left the list
// before the tracker ever saw them.
//
// It only needs HTTP: commits come from the GitHub REST API (commits?path=),
// each version of the file from raw.githubusercontent.com at that commit.
package listhistory

import (
	"encoding/json"
	"fmt"
	"sort"
	"time"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/discovery"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/mindustry"
)

// Address is one listed host:port, parsed exactly as discovery parses it.
type Address struct {
	Host string
	Port int
}

// Version is the file as of one commit: address -> group name. A commit that
// deleted the file is a Version with no addresses.
type Version struct {
	SHA       string
	At        time.Time
	Addresses map[Address]string
}

// Span is one continuous stretch an address was listed for.
type Span struct {
	Address
	GroupName     string
	AddedAt       time.Time
	AddedCommit   string
	RemovedAt     *time.Time
	RemovedCommit string
}

// listEntry covers every shape the list files have had: v6's {"address": "h:p"}
// and v7/v8's {"name": ..., "address": ["h:p", ...]}.
type listEntry struct {
	Name    string          `json:"name"`
	Address json.RawMessage `json:"address"`
}

// ParseList reads one version of a list file into address -> group name. The
// first group an address appears under wins, as in discovery.
func ParseList(body []byte) (map[Address]string, error) {
	var entries []listEntry
	if err := json.Unmarshal(body, &entries); err != nil {
		return nil, fmt.Errorf("decode list: %w", err)
	}

	out := make(map[Address]string)
	for _, e := range entries {
		var addresses []string
		if len(e.Address) > 0 && e.Address[0] == '"' {
			var one string
			if err := json.Unmarshal(e.Address, &one); err != nil {
				return nil, fmt.Errorf("decode address: %w", err)
			}
			addresses = []string{one}
		} else if len(e.Address) > 0 && string(e.Address) != "null" {
			if err := json.Unmarshal(e.Address, &addresses); err != nil {
				return nil, fmt.Errorf("decode addresses: %w", err)
			}
		}

		name := mindustry.SanitizeText(e.Name)
		for _, raw := range addresses {
			host, port := discovery.SplitAddress(raw)
			if host == "" {
				continue
			}
			key := Address{Host: host, Port: port}
			if _, ok := out[key]; !ok {
				out[key] = name
			}
		}
	}
	return out, nil
}

// BuildSpans turns the versions, oldest first, into listing spans. An address
// still listed in the last version keeps an open span (RemovedAt nil).
func BuildSpans(versions []Version) []Span {
	open := make(map[Address]*Span)
	var spans []Span

	for _, v := range versions {
		for addr, span := range open {
			if _, still := v.Addresses[addr]; still {
				continue
			}
			at := v.At
			span.RemovedAt = &at
			span.RemovedCommit = v.SHA
			spans = append(spans, *span)
			delete(open, addr)
		}
		for addr, group := range v.Addresses {
			if span, ok := open[addr]; ok {
				// Keep the latest name it was listed under.
				span.GroupName = group
				continue
			}
			open[addr] = &Span{Address: addr, GroupName: group, AddedAt: v.At, AddedCommit: v.SHA}
		}
	}
	for _, span := range open {
		spans = append(spans, *span)
	}

	sort.Slice(spans, func(i, j int) bool {
		a, b := spans[i], spans[j]
		if !a.AddedAt.Equal(b.AddedAt) {
			return a.AddedAt.Before(b.AddedAt)
		}
		if a.Host != b.Host {
			return a.Host < b.Host
		}
		return a.Port < b.Port
	})
	return spans
}
