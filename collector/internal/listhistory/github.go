package listhistory

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Source is where a serverlist URL's file lives on GitHub.
type Source struct {
	Owner string
	Repo  string
	Path  string
}

// ParseSource reads a raw.githubusercontent.com URL, in either the
// /<owner>/<repo>/refs/heads/<branch>/<path> or /<owner>/<repo>/<branch>/<path>
// form. Branch names with a slash are not supported (none of the lists use one).
func ParseSource(raw string) (Source, error) {
	u, err := url.Parse(raw)
	if err != nil {
		return Source{}, err
	}
	if u.Host != "raw.githubusercontent.com" {
		return Source{}, fmt.Errorf("not a raw.githubusercontent.com URL: %s", raw)
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) >= 6 && parts[2] == "refs" && parts[3] == "heads" {
		return Source{Owner: parts[0], Repo: parts[1], Path: strings.Join(parts[5:], "/")}, nil
	}
	if len(parts) >= 4 {
		return Source{Owner: parts[0], Repo: parts[1], Path: strings.Join(parts[3:], "/")}, nil
	}
	return Source{}, fmt.Errorf("unrecognised path: %s", raw)
}

// Commit is one commit that touched the file.
type Commit struct {
	SHA string
	At  time.Time
}

// Client talks to GitHub. Token is optional: the unauthenticated API allows 60
// requests an hour, and a full backfill needs about one per 100 commits.
type Client struct {
	HTTP    *http.Client
	Token   string
	APIBase string // default https://api.github.com
	RawBase string // default https://raw.githubusercontent.com
}

func (c *Client) apiBase() string {
	if c.APIBase != "" {
		return c.APIBase
	}
	return "https://api.github.com"
}

func (c *Client) rawBase() string {
	if c.RawBase != "" {
		return c.RawBase
	}
	return "https://raw.githubusercontent.com"
}

// errNotFound is a 404: at a commit that deleted the file, the file is gone.
var errNotFound = errors.New("not found")

func (c *Client) get(ctx context.Context, target string, api bool) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, err
	}
	if api {
		req.Header.Set("Accept", "application/vnd.github+json")
		if c.Token != "" {
			req.Header.Set("Authorization", "Bearer "+c.Token)
		}
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, errNotFound
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, fmt.Errorf("GET %s: %s %s", target, resp.Status, strings.TrimSpace(string(body)))
	}
	return io.ReadAll(io.LimitReader(resp.Body, 32<<20))
}

// Commits lists every commit that touched src.Path, oldest first. The date is
// the committer date: when the change landed on the branch, which is when the
// game started reading it.
func (c *Client) Commits(ctx context.Context, src Source) ([]Commit, error) {
	var out []Commit
	for page := 1; ; page++ {
		target := fmt.Sprintf("%s/repos/%s/%s/commits?path=%s&per_page=100&page=%d",
			c.apiBase(), src.Owner, src.Repo, url.QueryEscape(src.Path), page)
		body, err := c.get(ctx, target, true)
		if err != nil {
			return nil, err
		}
		var batch []struct {
			SHA    string `json:"sha"`
			Commit struct {
				Committer struct {
					Date time.Time `json:"date"`
				} `json:"committer"`
			} `json:"commit"`
		}
		if err := json.Unmarshal(body, &batch); err != nil {
			return nil, fmt.Errorf("decode commits page %d: %w", page, err)
		}
		for _, b := range batch {
			out = append(out, Commit{SHA: b.SHA, At: b.Commit.Committer.Date})
		}
		if len(batch) < 100 {
			break
		}
	}
	// The API lists newest first.
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, nil
}

// File fetches src.Path as of one commit. found is false when the commit
// deleted the file.
func (c *Client) File(ctx context.Context, src Source, sha string) (body []byte, found bool, err error) {
	target := fmt.Sprintf("%s/%s/%s/%s/%s", c.rawBase(), src.Owner, src.Repo, sha, src.Path)
	body, err = c.get(ctx, target, false)
	if errors.Is(err, errNotFound) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	return body, true, nil
}
