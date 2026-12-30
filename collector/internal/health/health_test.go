package health

import (
	"testing"
	"time"
)

func TestEvaluate(t *testing.T) {
	age := func(s float64) *float64 { return &s }
	for name, tc := range map[string]struct {
		age *float64
		ok  bool
	}{
		"no samples":         {nil, false},
		"recent":             {age(30), true},
		"slightly in future": {age(-2), true},
		"at the limit":       {age(900), true},
		"stale":              {age(901), false},
	} {
		if _, err := evaluate(tc.age, 15*time.Minute); (err == nil) != tc.ok {
			t.Errorf("%s: err = %v, want ok = %v", name, err, tc.ok)
		}
	}
}
