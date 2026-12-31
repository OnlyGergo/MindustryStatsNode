// Package geoip resolves an IP to a 2-letter country code or, with a city
// database, to approximate coordinates.  Each Lookup wraps one .mmdb file.
//
// Replaces backend/src/utils/countryLookup.ts, which used ip3country's bundled
// dataset.  Here the database is an external .mmdb file refreshed out of band;
// Reload re-opens it so a refreshed file is picked up without a restart.
package geoip

import (
	"fmt"
	"log/slog"
	"net/netip"
	"sync"

	"github.com/oschwald/maxminddb-golang/v2"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/logging"
)

// Lookup is safe for concurrent use: the collector's workers all read through it
// while discovery swaps the reader underneath them.
type Lookup struct {
	path string
	log  *slog.Logger

	mu     sync.RWMutex
	reader *maxminddb.Reader
}

// New opens the database.  A missing or broken file is not fatal -- the country
// code and location are decoration on a server row, so lookups just come back
// empty until a Reload finds a usable file.
func New(path string) *Lookup {
	l := &Lookup{path: path, log: logging.New("GeoIP")}
	if err := l.Reload(); err != nil {
		l.log.Warn("geoip database unavailable; its lookups will be empty", "path", path, "err", err)
	}
	return l
}

// Reload re-opens the file and closes the previous reader once no lookup can
// still be inside it.
func (l *Lookup) Reload() error {
	reader, err := maxminddb.Open(l.path)
	if err != nil {
		return fmt.Errorf("open geoip database %q: %w", l.path, err)
	}

	l.mu.Lock()
	previous := l.reader
	l.reader = reader
	l.mu.Unlock()

	if previous != nil {
		if err := previous.Close(); err != nil {
			l.log.Warn("failed closing previous geoip reader", "err", err)
		}
	}

	l.log.Info("geoip database opened", "path", l.path)
	return nil
}

// Country returns the ISO country code for an address, or "" when the address
// is unknown to the database (ip3country's null).
func (l *Lookup) Country(addr netip.Addr) string {
	if !addr.IsValid() {
		return ""
	}

	l.mu.RLock()
	reader := l.reader
	l.mu.RUnlock()

	if reader == nil {
		return ""
	}

	var isoCode string
	if err := reader.Lookup(addr).DecodePath(&isoCode, "country", "iso_code"); err != nil {
		l.log.Debug("country lookup failed", "ip", addr.String(), "err", err)
		return ""
	}
	if len(isoCode) != 2 {
		return ""
	}
	return isoCode
}

// Coordinates is a WGS84 position in degrees.
type Coordinates struct {
	Latitude  float64
	Longitude float64
}

// cityRecord covers both layouts city databases come in: nested under
// "location" (MaxMind, DB-IP) and flat (ip-location-db).  Pointers tell a
// missing value from a real 0.
type cityRecord struct {
	Location struct {
		Latitude  *float64 `maxminddb:"latitude"`
		Longitude *float64 `maxminddb:"longitude"`
	} `maxminddb:"location"`
	Latitude  *float64 `maxminddb:"latitude"`
	Longitude *float64 `maxminddb:"longitude"`
}

func (r cityRecord) coordinates() *Coordinates {
	lat, lon := r.Location.Latitude, r.Location.Longitude
	if lat == nil || lon == nil {
		lat, lon = r.Latitude, r.Longitude
	}
	if lat == nil || lon == nil {
		return nil
	}
	// 0,0 is how some databases spell "unknown", and nobody hosts there.
	if *lat == 0 && *lon == 0 {
		return nil
	}
	if !(*lat >= -90 && *lat <= 90 && *lon >= -180 && *lon <= 180) {
		return nil
	}
	return &Coordinates{Latitude: *lat, Longitude: *lon}
}

// Location returns the approximate position of an address, or nil when the
// database has none for it.  Needs a city database.
func (l *Lookup) Location(addr netip.Addr) *Coordinates {
	if !addr.IsValid() {
		return nil
	}

	l.mu.RLock()
	reader := l.reader
	l.mu.RUnlock()

	if reader == nil {
		return nil
	}

	var record cityRecord
	if err := reader.Lookup(addr).Decode(&record); err != nil {
		l.log.Debug("location lookup failed", "ip", addr.String(), "err", err)
		return nil
	}
	return record.coordinates()
}

// CountryString is lookupCountryFromIPSync: the same lookup keyed by a textual
// address.
func (l *Lookup) CountryString(ip string) string {
	addr, err := netip.ParseAddr(ip)
	if err != nil {
		return ""
	}
	return l.Country(addr)
}

// Close releases the reader.
func (l *Lookup) Close() error {
	l.mu.Lock()
	reader := l.reader
	l.reader = nil
	l.mu.Unlock()

	if reader == nil {
		return nil
	}
	return reader.Close()
}
