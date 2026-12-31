// Command collector owns the Mindustry stats write path: migrations,
// discovery, polling and every database write.  The TypeScript backend keeps
// the API and SSR reads.
//
// Wiring mirrors backend/src/index.ts, including its SIGTERM/SIGINT graceful
// shutdown.
package main

import (
	"fmt"
	"os"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/logging"
)

// commands are the one-off runs; with no argument the collector itself runs.
var commands = map[string]func() error{
	"backfill-list-history": backfillListHistory,
	"healthcheck":           healthcheck,
	"rebuild-map-stats":     rebuildMapStats,
	"resubmit-fallback":     resubmitFallback,
}

func main() {
	name, fn := "collector", run
	if len(os.Args) > 1 {
		name = os.Args[1]
		command, ok := commands[name]
		if !ok {
			fmt.Fprintf(os.Stderr, "unknown command %q\n", name)
			os.Exit(2)
		}
		fn = command
	}
	if err := fn(); err != nil {
		logging.New("Main").Error(name+" failed", "err", err)
		os.Exit(1)
	}
}
