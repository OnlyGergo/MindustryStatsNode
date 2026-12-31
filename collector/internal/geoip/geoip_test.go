package geoip

import (
	"net/netip"
	"path/filepath"
	"testing"
)

func TestMissingDatabaseIsNotFatal(t *testing.T) {
	// The country code is decoration on a server row: a missing mmdb must leave
	// the collector polling, just without country codes.
	l := New(filepath.Join(t.TempDir(), "missing.mmdb"))
	defer l.Close()

	if got := l.Country(netip.MustParseAddr("8.8.8.8")); got != "" {
		t.Errorf("Country() = %q, want an empty code with no database", got)
	}
	if got := l.CountryString("8.8.8.8"); got != "" {
		t.Errorf("CountryString() = %q, want an empty code with no database", got)
	}
	if got := l.Location(netip.MustParseAddr("8.8.8.8")); got != nil {
		t.Errorf("Location() = %v, want nil with no database", got)
	}
	if err := l.Reload(); err == nil {
		t.Error("Reload() of a missing file should report the failure")
	}
}

func TestCityRecordCoordinates(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	nested := func(lat, lon *float64) (r cityRecord) {
		r.Location.Latitude, r.Location.Longitude = lat, lon
		return r
	}

	cases := map[string]struct {
		record cityRecord
		want   *Coordinates
	}{
		"nested":         {nested(f(50.1), f(8.7)), &Coordinates{50.1, 8.7}},
		"flat":           {cityRecord{Latitude: f(50.1), Longitude: f(8.7)}, &Coordinates{50.1, 8.7}},
		"on the equator": {nested(f(0), f(8.7)), &Coordinates{0, 8.7}},
		"no location":    {cityRecord{}, nil},
		"latitude only":  {nested(f(50.1), nil), nil},
		"null island":    {nested(f(0), f(0)), nil},
		"out of range":   {nested(f(91), f(8.7)), nil},
	}
	for name, tc := range cases {
		got := tc.record.coordinates()
		if (got == nil) != (tc.want == nil) || (got != nil && *got != *tc.want) {
			t.Errorf("%s: coordinates() = %v, want %v", name, got, tc.want)
		}
	}
}

func TestInvalidAddressesReturnNoCode(t *testing.T) {
	l := New(filepath.Join(t.TempDir(), "missing.mmdb"))
	defer l.Close()

	if got := l.CountryString("not-an-ip"); got != "" {
		t.Errorf("CountryString(%q) = %q, want %q", "not-an-ip", got, "")
	}
	if got := l.Country(netip.Addr{}); got != "" {
		t.Errorf("Country(zero addr) = %q, want %q", got, "")
	}
}

func TestCloseIsIdempotent(t *testing.T) {
	l := New(filepath.Join(t.TempDir(), "missing.mmdb"))
	if err := l.Close(); err != nil {
		t.Fatalf("Close() error = %v", err)
	}
	if err := l.Close(); err != nil {
		t.Fatalf("second Close() error = %v", err)
	}
}
