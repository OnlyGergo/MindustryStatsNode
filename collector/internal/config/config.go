// Package config parses the collector's environment.
//
// The variable names are the ones backend/src/shared/config.ts and
// backend/src/index.ts already read, so a deployment keeps the same .env after
// the write path moves from TS to Go.
package config

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

// DBConfig mirrors backend/src/config/env.ts's DB_* block.
type DBConfig struct {
	Host     string
	Port     int
	Name     string
	User     string
	Password string
	// URL, when set (DATABASE_URL), wins over the individual fields.
	URL string
	// MaxConns mirrors the Sequelize pool's `max`.
	MaxConns int32
	MinConns int32
}

// DSN renders the connection string handed to pgxpool.
func (d DBConfig) DSN() string {
	if d.URL != "" {
		return d.URL
	}
	return fmt.Sprintf(
		"postgres://%s:%s@%s:%d/%s",
		url(d.User), url(d.Password), d.Host, d.Port, d.Name,
	)
}

type DiscoveryConfig struct {
	// ServerListInterval is SERVER_LIST_INTERVAL_MS (default 24h).
	ServerListInterval time.Duration
	// FetchTimeout bounds one serverlist HTTP fetch.
	FetchTimeout time.Duration
}

type CollectorConfig struct {
	// Secondary is COLLECTOR_ROLE=secondary, see Config.Secondary.
	Secondary bool
	// Concurrency is COLLECTION_CONCURRENCY: how many servers are queried at once.
	Concurrency int
	// MindustryTimeout is MINDUSTRY_TIMEOUT_MS: the UDP response deadline.
	MindustryTimeout time.Duration
	// DataCollectionInterval is DATA_COLLECTION_INTERVAL_MS: how often the whole
	// server list is re-queued.
	DataCollectionInterval time.Duration
	// ServerCollectionInterval is SERVER_COLLECTION_INTERVAL_MS: the window the
	// rate limit below applies to (p-queue's `interval`).
	ServerCollectionInterval time.Duration
	// FullCollectionInterval is FULL_COLLECTION_INTERVAL_MS (default 24h): how
	// often a sweep polls EVERY live member of a merged family rather than only
	// its primary, so a skipped address can take over if the server moves back.
	FullCollectionInterval time.Duration
	// RawQueueCapacity bounds the poll-result channel.  p-queue's TS counterpart
	// was unbounded; a bound turns a stalled processor into backpressure on the
	// pollers rather than unbounded memory growth.
	RawQueueCapacity int
}

// IntervalCap is p-queue's `intervalCap`: the most tasks that may *start*
// within one ServerCollectionInterval.  ServerCollectorService.ts set it to
// twice the concurrency.
func (c CollectorConfig) IntervalCap() int {
	return c.Concurrency * 2
}

type ProcessorConfig struct {
	// Secondary is COLLECTOR_ROLE=secondary, see Config.Secondary.
	Secondary bool
	// QueuePollTimeout is QUEUE_POLL_TIMEOUT_MS: how often the raw queue is drained.
	QueuePollTimeout time.Duration
}

type PeaksConfig struct {
	// RefreshInterval is NETWORK_PEAKS_REFRESH_INTERVAL_MS: how often recent
	// hours are folded into network_peaks.
	RefreshInterval time.Duration
	// Lookback is NETWORK_PEAKS_LOOKBACK_MS: how far back each refresh reads.
	// It has to cover the still-open hour plus any continuous aggregate lag.
	Lookback time.Duration
	// RebuildInterval is NETWORK_PEAKS_REBUILD_INTERVAL_MS: how often every
	// network's peak is recomputed from all history.
	RebuildInterval time.Duration
}

type GeoIPConfig struct {
	// Path is the country .mmdb file, refreshed out of band by whatever updates it.
	Path string
	// CityPath is the city .mmdb file, used only for coordinates.
	CityPath string
	// ReloadInterval re-opens the files so an external refresh is picked up.
	// Discovery also reopens it at the end of every cycle.
	ReloadInterval time.Duration
}

// MapStatsConfig drives the map statistics jobs (internal/mapstats).
type MapStatsConfig struct {
	// Enabled is MAP_STATS_ENABLED (default true); false turns the jobs off and
	// leaves the last report in place.
	Enabled bool
	// Interval is MAP_STATS_INTERVAL_MS (default 1h): how often new sessions and
	// usage are picked up.
	Interval time.Duration
	// ReportInterval is MAP_STATS_REPORT_INTERVAL_MS (default 0, every cycle): the
	// report is the heaviest step, so it can run less often.
	ReportInterval time.Duration
	// MinPlays is MAP_MIN_PLAYS (default 5): a map is reported once it has this
	// many server_maps_history rows.
	MinPlays int
}

type Config struct {
	// Secondary is COLLECTOR_ROLE=secondary: only poll and write the servers the
	// primary collector cannot reach (servers.datacenter_blocked).  Migrations,
	// discovery, network peaks and map stats stay with the primary.
	Secondary bool

	NodeEnv  string
	LogLevel string
	// LogDir is LOG_DIR: where tiered log files go; "off" disables them.
	LogDir string
	// LogRetainDays / LogErrorRetainDays are how many days of all-level and
	// error-only logs are kept.
	LogRetainDays      int
	LogErrorRetainDays int

	DB            DBConfig
	MigrationsDir string

	Discovery DiscoveryConfig
	Collector CollectorConfig
	Processor ProcessorConfig
	GeoIP     GeoIPConfig
	Peaks     PeaksConfig
	MapStats  MapStatsConfig

	// FallbackPath is FALLBACK_DB_PATH: the SQLite file that keeps samples
	// Postgres refused; "off" disables it.
	FallbackPath string

	// HealthMaxAge is HEALTH_MAX_AGE_MS: how old the newest inserted sample may
	// be before `collector healthcheck` fails.  Defaults to three collection
	// intervals.
	HealthMaxAge time.Duration

	// DryRun runs every loop and every read, but skips the statements that would
	// change data, logging what they would have written instead.  This is
	// migration step 8's validation pass.
	DryRun bool
}

// Load reads the environment (after loading .env files, as dotenv does for the
// TS side) and applies the same defaults index.ts used.
func Load() (Config, error) {
	loadEnvFiles()

	collectionIntervalMs := intVal("DATA_COLLECTION_INTERVAL_MS", 300_000)
	mapStatsIntervalMs := intVal("MAP_STATS_INTERVAL_MS", 3_600_000)

	// The secondary is meant for a small machine: no log files and few
	// connections unless asked for.
	role := strings.ToLower(strings.TrimSpace(str("COLLECTOR_ROLE", "primary")))
	if role != "primary" && role != "secondary" {
		return Config{}, fmt.Errorf("COLLECTOR_ROLE must be primary or secondary, got %q", role)
	}
	secondary := role == "secondary"
	logDir, maxConns, minConns, queueCapacity := "./logs", 20, 5, 100_000
	if secondary {
		logDir, maxConns, minConns, queueCapacity = "off", 6, 1, 10_000
	}

	cfg := Config{
		Secondary: secondary,

		NodeEnv:  str("NODE_ENV", "development"),
		LogLevel: str("LOG_LEVEL", "info"),

		LogDir:             pathOrOff("LOG_DIR", logDir),
		LogRetainDays:      intVal("LOG_RETAIN_DAYS", 7),
		LogErrorRetainDays: intVal("LOG_ERROR_RETAIN_DAYS", 14),

		DB: DBConfig{
			Host:     str("DB_HOST", "localhost"),
			Port:     intVal("DB_PORT", 5432),
			Name:     str("DB_NAME", "mindustry_stats"),
			User:     str("DB_USER", "postgres"),
			Password: str("DB_PASSWORD", ""),
			URL:      str("DATABASE_URL", ""),
			MaxConns: int32(intVal("DB_POOL_MAX", maxConns)),
			MinConns: int32(intVal("DB_POOL_MIN", minConns)),
		},
		MigrationsDir: str("MIGRATIONS_DIR", defaultMigrationsDir()),

		Discovery: DiscoveryConfig{
			ServerListInterval: msVal("SERVER_LIST_INTERVAL_MS", 86_400_000),
			FetchTimeout:       msVal("SERVER_LIST_FETCH_TIMEOUT_MS", 30_000),
		},
		Collector: CollectorConfig{
			Secondary:                secondary,
			Concurrency:              intVal("COLLECTION_CONCURRENCY", defaultConcurrency()),
			MindustryTimeout:         msVal("MINDUSTRY_TIMEOUT_MS", 1_000),
			DataCollectionInterval:   time.Duration(collectionIntervalMs) * time.Millisecond,
			ServerCollectionInterval: msVal("SERVER_COLLECTION_INTERVAL_MS", 1_000),
			FullCollectionInterval:   msVal("FULL_COLLECTION_INTERVAL_MS", 86_400_000),
			RawQueueCapacity:         intVal("RAW_QUEUE_CAPACITY", queueCapacity),
		},
		Processor: ProcessorConfig{
			Secondary:        secondary,
			QueuePollTimeout: msVal("QUEUE_POLL_TIMEOUT_MS", 10_000),
		},
		GeoIP: GeoIPConfig{
			Path:           str("GEOIP_MMDB_PATH", "./geoip/country.mmdb"),
			CityPath:       str("GEOIP_CITY_MMDB_PATH", "./geoip/city.mmdb"),
			ReloadInterval: msVal("GEOIP_RELOAD_INTERVAL_MS", 86_400_000),
		},

		Peaks: PeaksConfig{
			RefreshInterval: msVal("NETWORK_PEAKS_REFRESH_INTERVAL_MS", 600_000),
			Lookback:        msVal("NETWORK_PEAKS_LOOKBACK_MS", 10_800_000),
			RebuildInterval: msVal("NETWORK_PEAKS_REBUILD_INTERVAL_MS", 86_400_000),
		},

		MapStats: MapStatsConfig{
			Enabled:  boolVal("MAP_STATS_ENABLED", true),
			Interval: time.Duration(mapStatsIntervalMs) * time.Millisecond,
			// 0 = every cycle.
			ReportInterval: msVal("MAP_STATS_REPORT_INTERVAL_MS", 0),
			MinPlays:       intVal("MAP_MIN_PLAYS", 5),
		},

		FallbackPath: pathOrOff("FALLBACK_DB_PATH", "./data/fallback.db"),
		HealthMaxAge: msVal("HEALTH_MAX_AGE_MS", 3*collectionIntervalMs),

		DryRun: boolVal("DRY_RUN", false),
	}

	return cfg, cfg.validate()
}

func (c Config) validate() error {
	if c.LogDir != "" && (c.LogRetainDays < 1 || c.LogErrorRetainDays < 1) {
		return fmt.Errorf("LOG_RETAIN_DAYS and LOG_ERROR_RETAIN_DAYS must be at least 1, got %d and %d", c.LogRetainDays, c.LogErrorRetainDays)
	}
	if c.Collector.Concurrency < 1 {
		return fmt.Errorf("COLLECTION_CONCURRENCY must be at least 1, got %d", c.Collector.Concurrency)
	}
	if c.Collector.RawQueueCapacity < 1 {
		return fmt.Errorf("RAW_QUEUE_CAPACITY must be at least 1, got %d", c.Collector.RawQueueCapacity)
	}
	if c.MapStats.MinPlays < 1 {
		return fmt.Errorf("MAP_MIN_PLAYS must be at least 1, got %d", c.MapStats.MinPlays)
	}
	for name, d := range map[string]time.Duration{
		"SERVER_LIST_INTERVAL_MS":           c.Discovery.ServerListInterval,
		"MINDUSTRY_TIMEOUT_MS":              c.Collector.MindustryTimeout,
		"DATA_COLLECTION_INTERVAL_MS":       c.Collector.DataCollectionInterval,
		"SERVER_COLLECTION_INTERVAL_MS":     c.Collector.ServerCollectionInterval,
		"FULL_COLLECTION_INTERVAL_MS":       c.Collector.FullCollectionInterval,
		"QUEUE_POLL_TIMEOUT_MS":             c.Processor.QueuePollTimeout,
		"NETWORK_PEAKS_REFRESH_INTERVAL_MS": c.Peaks.RefreshInterval,
		"NETWORK_PEAKS_LOOKBACK_MS":         c.Peaks.Lookback,
		"NETWORK_PEAKS_REBUILD_INTERVAL_MS": c.Peaks.RebuildInterval,
		"MAP_STATS_INTERVAL_MS":             c.MapStats.Interval,
		"HEALTH_MAX_AGE_MS":                 c.HealthMaxAge,
	} {
		if d <= 0 {
			return fmt.Errorf("%s must be positive, got %s", name, d)
		}
	}
	return nil
}

// pathOrOff reads a path; "off" or "none" yields "" (disabled).
func pathOrOff(key, fallback string) string {
	path := str(key, fallback)
	switch strings.ToLower(path) {
	case "off", "none", "false":
		return ""
	}
	return path
}

// getDefaultConcurrency() from index.ts.
func defaultConcurrency() int {
	if n := int(float64(runtime.NumCPU()) * 1.5); n > 4 {
		return n
	}
	return 4
}

// The collector runs from the repo root or from collector/, and the migrations
// live in backend/migrations either way.
func defaultMigrationsDir() string {
	for _, candidate := range []string{"../../migrations", "migrations"} {
		if info, err := os.Stat(candidate); err == nil && info.IsDir() {
			abs, err := filepath.Abs(candidate)
			if err == nil {
				return abs
			}
			return candidate
		}
	}
	return "migrations"
}

// dotenv.config() equivalent.  Existing environment variables always win, which
// is godotenv.Load's behaviour and dotenv's.
func loadEnvFiles() {
	if explicit := os.Getenv("ENV_FILE"); explicit != "" {
		_ = godotenv.Load(explicit)
		return
	}
	for _, candidate := range []string{".env", "backend/.env", "../backend/.env"} {
		if _, err := os.Stat(candidate); err == nil {
			_ = godotenv.Load(candidate)
		}
	}
}

func str(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return fallback
}

func intVal(key string, fallback int) int {
	raw, ok := os.LookupEnv(key)
	if !ok || raw == "" {
		return fallback
	}
	// parseInt() semantics: a trailing suffix is ignored rather than fatal.
	n, ok := ParseIntPrefix(raw)
	if !ok {
		return fallback
	}
	return n
}

func msVal(key string, fallbackMs int) time.Duration {
	return time.Duration(intVal(key, fallbackMs)) * time.Millisecond
}

func boolVal(key string, fallback bool) bool {
	raw, ok := os.LookupEnv(key)
	if !ok || raw == "" {
		return fallback
	}
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	}
	return fallback
}

// ParseIntPrefix mirrors JavaScript's parseInt: leading whitespace and an
// optional sign, then as many digits as are there, ignoring the rest.
func ParseIntPrefix(s string) (int, bool) {
	s = strings.TrimSpace(s)
	end := 0
	if end < len(s) && (s[end] == '+' || s[end] == '-') {
		end++
	}
	digits := end
	for digits < len(s) && s[digits] >= '0' && s[digits] <= '9' {
		digits++
	}
	if digits == end {
		return 0, false
	}
	n, err := strconv.Atoi(s[:digits])
	if err != nil {
		return 0, false
	}
	return n, true
}

// url percent-encodes the credential parts of a DSN.
func url(s string) string {
	replacer := strings.NewReplacer(
		"%", "%25", ":", "%3A", "/", "%2F", "?", "%3F", "#", "%23",
		"[", "%5B", "]", "%5D", "@", "%40", " ", "%20",
	)
	return replacer.Replace(s)
}
