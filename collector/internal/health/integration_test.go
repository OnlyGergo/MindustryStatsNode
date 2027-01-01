package health

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/config"
)

// Each role's check must see only its own servers.  Set COLLECTOR_TEST_DSN as
// for the repository tests.
func TestCheckIgnoresTheOtherCollectorsServers(t *testing.T) {
	dsn := os.Getenv("COLLECTOR_TEST_DSN")
	if dsn == "" {
		t.Skip("COLLECTOR_TEST_DSN is not set; skipping database integration tests")
	}
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)

	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := conn.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	seed := func(id int, blocked bool, age time.Duration) {
		t.Helper()
		exec(`INSERT INTO servers (id, host, port, server_group_id, datacenter_blocked) VALUES ($1, 'h' || $1::int, 6567, 1, $2)`, id, blocked)
		exec(`INSERT INTO server_current (server_id, timestamp, players, online) VALUES ($1, $2, 0, true)`, id, time.Now().Add(-age))
	}
	check := func(what string, secondary, want bool) {
		t.Helper()
		_, err := Check(ctx, config.Config{DB: config.DBConfig{URL: dsn}, Secondary: secondary, HealthMaxAge: 15 * time.Minute})
		if (err == nil) != want {
			t.Errorf("%s: err = %v, want healthy = %v", what, err, want)
		}
	}

	exec(`TRUNCATE server_current, servers, server_groups RESTART IDENTITY CASCADE`)
	exec(`INSERT INTO server_groups (id, name) VALUES (1, 'N')`)
	check("primary without samples", false, false)
	check("secondary without servers", true, true)

	seed(1, false, time.Hour)
	seed(2, true, time.Minute)
	check("stalled primary beside a working secondary", false, false)
	check("working secondary", true, true)

	exec(`UPDATE server_current SET timestamp = now() - CASE server_id WHEN 1 THEN interval '1 minute' ELSE interval '1 hour' END`)
	check("working primary", false, true)
	check("stalled secondary beside a working primary", true, false)
}
