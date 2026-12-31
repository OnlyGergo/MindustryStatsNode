package listhistory

import (
	"context"
	"log/slog"
	"sync"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/repository"
)

// fetchConcurrency bounds parallel raw.githubusercontent.com fetches.
const fetchConcurrency = 6

// Backfill rebuilds the git-sourced spans of every serverlist, inactive ones
// included. A list whose URL is not on GitHub is skipped; one that fails is
// logged and skipped, so the others still land.
func Backfill(ctx context.Context, repo *repository.Repository, client *Client, log *slog.Logger) error {
	lists, err := repo.GetEveryServerList(ctx)
	if err != nil {
		return err
	}

	for _, list := range lists {
		src, err := ParseSource(list.URL)
		if err != nil {
			log.Warn("Skipping serverlist: not a GitHub file", "list", list.Name, "err", err)
			continue
		}
		spans, err := listSpans(ctx, client, src, log.With("list", list.Name))
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			log.Error("Backfill failed for serverlist", "list", list.Name, "err", err)
			continue
		}

		rows := make([]repository.GitPresenceSpan, len(spans))
		for i, s := range spans {
			rows[i] = repository.GitPresenceSpan{
				Host: s.Host, Port: s.Port, GroupName: s.GroupName,
				AddedAt: s.AddedAt, AddedCommit: s.AddedCommit,
				RemovedAt: s.RemovedAt, RemovedCommit: s.RemovedCommit,
			}
		}
		if err := repo.ReplaceGitPresence(ctx, list.ID, rows); err != nil {
			return err
		}
		log.Info("Backfilled serverlist history", "list", list.Name, "spans", len(rows))
	}
	return nil
}

// listSpans reads every version of one file and turns them into spans.
func listSpans(ctx context.Context, client *Client, src Source, log *slog.Logger) ([]Span, error) {
	commits, err := client.Commits(ctx, src)
	if err != nil {
		return nil, err
	}
	log.Info("Reading list history", "repo", src.Owner+"/"+src.Repo, "path", src.Path, "commits", len(commits))

	versions := make([]*Version, len(commits))
	errs := make([]error, len(commits))
	sem := make(chan struct{}, fetchConcurrency)
	var wg sync.WaitGroup
	for i, c := range commits {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			body, found, err := client.File(ctx, src, c.SHA)
			if err != nil {
				errs[i] = err
				return
			}
			v := &Version{SHA: c.SHA, At: c.At, Addresses: map[Address]string{}}
			if found {
				addresses, err := ParseList(body)
				if err != nil {
					// A commit with broken JSON was broken for the game too, but
					// reading it as "empty" would remove and re-add everything.
					log.Warn("Skipping unparseable version", "sha", c.SHA, "err", err)
					return
				}
				v.Addresses = addresses
			}
			versions[i] = v
		}()
	}
	wg.Wait()

	ordered := make([]Version, 0, len(versions))
	for i, v := range versions {
		if errs[i] != nil {
			return nil, errs[i]
		}
		if v != nil {
			ordered = append(ordered, *v)
		}
	}
	return BuildSpans(ordered), nil
}
