// Package fallback keeps the poll results Postgres refused in a local SQLite
// file, so a database outage does not lose player history.  They are stored
// raw, exactly as polled; the rows are derived again when they are resubmitted,
// which nothing does on its own: that is `collector resubmit-fallback`.
package fallback

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite" // pure Go driver, so CGO_ENABLED=0 still works

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/collector"
)

// StoredSample is a poll result read back with its row ID.
type StoredSample struct {
	ID  int64
	Raw collector.RawServerData
}

// Store is the SQLite file.  It is safe for concurrent use, also by the live
// collector and a resubmit in another process.
type Store struct{ db *sql.DB }

const schema = `
	CREATE TABLE IF NOT EXISTS failed_samples (
		id           INTEGER PRIMARY KEY AUTOINCREMENT,
		server_id    INTEGER NOT NULL,
		timestamp_ms INTEGER NOT NULL,
		sample       TEXT    NOT NULL,
		UNIQUE (server_id, timestamp_ms)
	)`

// Open opens the file, creating it and its directory if needed.
func Open(ctx context.Context, path string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, fmt.Errorf("create fallback directory: %w", err)
	}
	return open(ctx, path)
}

// OpenExisting is Open for readers: it returns nil when there is no file.
func OpenExisting(ctx context.Context, path string) (*Store, error) {
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		return nil, nil
	} else if err != nil {
		return nil, fmt.Errorf("open fallback database: %w", err)
	}
	return open(ctx, path)
}

func open(ctx context.Context, path string) (*Store, error) {
	// busy_timeout waits out another process's write instead of failing.
	dsn := url.URL{Scheme: "file", Opaque: (&url.URL{Path: path}).EscapedPath(), RawQuery: "_pragma=busy_timeout(5000)"}
	db, err := sql.Open("sqlite", dsn.String())
	if err != nil {
		return nil, fmt.Errorf("open fallback database: %w", err)
	}
	db.SetMaxOpenConns(1)
	if _, err := db.ExecContext(ctx, schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("open fallback database %q: %w", path, err)
	}
	return &Store{db: db}, nil
}

func (s *Store) Close() error { return s.db.Close() }

// Save stores the samples in one transaction.  A sample already stored for the
// same (server_id, timestamp) is the same observation and is skipped.
func (s *Store) Save(ctx context.Context, samples []collector.RawServerData) error {
	return s.inTx(ctx, "save fallback samples", func(tx *sql.Tx) error {
		stmt, err := tx.PrepareContext(ctx, `
			INSERT INTO failed_samples (server_id, timestamp_ms, sample) VALUES (?, ?, ?)
			ON CONFLICT DO NOTHING`)
		if err != nil {
			return err
		}
		defer stmt.Close()

		for _, sample := range samples {
			body, err := json.Marshal(sample)
			if err != nil {
				return err
			}
			if _, err := stmt.ExecContext(ctx, sample.ServerID, sample.Timestamp.UnixMilli(), string(body)); err != nil {
				return err
			}
		}
		return nil
	})
}

// Count returns how many samples are waiting.
func (s *Store) Count(ctx context.Context) (int, error) {
	var n int
	if err := s.db.QueryRowContext(ctx, `SELECT count(*) FROM failed_samples`).Scan(&n); err != nil {
		return 0, fmt.Errorf("count fallback samples: %w", err)
	}
	return n, nil
}

// After returns up to limit samples with an ID above after, in ID order.
func (s *Store) After(ctx context.Context, after int64, limit int) ([]StoredSample, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, sample FROM failed_samples WHERE id > ? ORDER BY id LIMIT ?`, after, limit)
	if err != nil {
		return nil, fmt.Errorf("read fallback samples: %w", err)
	}
	defer rows.Close()

	var samples []StoredSample
	for rows.Next() {
		var (
			stored StoredSample
			body   string
		)
		if err := rows.Scan(&stored.ID, &body); err != nil {
			return nil, fmt.Errorf("read fallback samples: %w", err)
		}
		if err := json.Unmarshal([]byte(body), &stored.Raw); err != nil {
			return nil, fmt.Errorf("decode fallback sample %d: %w", stored.ID, err)
		}
		samples = append(samples, stored)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read fallback samples: %w", err)
	}
	return samples, nil
}

// Delete removes samples that reached Postgres.
func (s *Store) Delete(ctx context.Context, samples []StoredSample) error {
	return s.inTx(ctx, "delete fallback samples", func(tx *sql.Tx) error {
		for _, sample := range samples {
			if _, err := tx.ExecContext(ctx, `DELETE FROM failed_samples WHERE id = ?`, sample.ID); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Store) inTx(ctx context.Context, op string, fn func(tx *sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("%s: %w", op, err)
	}
	defer tx.Rollback() //nolint:errcheck // no-op once committed
	if err := fn(tx); err != nil {
		return fmt.Errorf("%s: %w", op, err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("%s: %w", op, err)
	}
	return nil
}
