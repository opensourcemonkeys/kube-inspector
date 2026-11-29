package business

import (
	"testing"
	"time"

	"kube-ins/internal/models"
)

func TestCachedCertCheckTTLAndForce(t *testing.T) {
	runs := 0
	run := func() models.ClusterCheck {
		runs++
		return models.ClusterCheck{ID: "tls", State: models.CheckOK}
	}
	t0 := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	const cluster = "cert-cache-ttl"

	cachedCertCheck(cluster, t0, false, run)
	cachedCertCheck(cluster, t0.Add(5*time.Minute), false, run)
	if runs != 1 {
		t.Fatalf("runs = %d after a call within the TTL, want 1", runs)
	}
	cachedCertCheck(cluster, t0.Add(11*time.Minute), false, run)
	if runs != 2 {
		t.Fatalf("runs = %d after the TTL, want 2", runs)
	}
	cachedCertCheck(cluster, t0.Add(11*time.Minute+time.Second), true, run)
	if runs != 3 {
		t.Fatalf("runs = %d after force, want 3", runs)
	}
	other := 0
	cachedCertCheck("cert-cache-other", t0, false, func() models.ClusterCheck { other++; return models.ClusterCheck{ID: "tls"} })
	if other != 1 {
		t.Fatalf("the cache is per cluster")
	}
}

func TestCachedCertCheckDoesNotKeepFailures(t *testing.T) {
	runs := 0
	run := func() models.ClusterCheck {
		runs++
		return models.ClusterCheck{ID: "tls", State: models.CheckUnknown, ErrorCode: "forbidden"}
	}
	t0 := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	cachedCertCheck("cert-cache-fail", t0, false, run)
	cachedCertCheck("cert-cache-fail", t0.Add(time.Second), false, run)
	if runs != 2 {
		t.Fatalf("runs = %d — a check that could not run must be retried, not cached", runs)
	}
}

func saveFindingScan(t *testing.T, id string, finished time.Time, vulns []models.TrivyVulnerability) {
	t.Helper()
	sc, m := mkScan(id, finished)
	sc.SchemaVersion = models.TrivyScanSchemaVersion
	sc.Images = []models.TrivyImageCoverage{{Image: "nginx:1.27", Status: "scanned",
		Workloads: []models.TrivyWorkloadRef{{Kind: "Deployment", Name: "front", Namespace: "web"}}}}
	sc.ImageTargets = map[string][]models.TrivyTarget{"nginx:1.27": {{Class: "os-pkgs", Vulnerabilities: vulns}}}
	if err := SaveTrivyScan(sc, m); err != nil {
		t.Fatal(err)
	}
}

func TestSecurityCheck(t *testing.T) {
	histHome(t)
	now := time.Now()

	if c := securityCheck("c1", now, false); c.ID != "security" || c.State != models.CheckIdle {
		t.Fatalf("no scans = %+v", c)
	}

	saveFindingScan(t, "scan-1", now, []models.TrivyVulnerability{
		{VulnerabilityID: "CVE-A", PkgName: "openssl", Severity: "CRITICAL", FixedVersion: "3.1"},
		{VulnerabilityID: "CVE-B", PkgName: "zlib", Severity: "HIGH"},
	})
	c := securityCheck("c1", now, false)
	if c.State != models.CheckErr || c.Critical != 1 || c.High != 1 || c.ScannedAt == "" {
		t.Fatalf("with findings = %+v", c)
	}

	// Accepting a risk changes the exceptions file, which must invalidate the
	// cached counts without a force.
	if _, err := AddTrivyException("c1", models.TrivyException{Kind: "vuln", VulnerabilityID: "CVE-A", ImageRepo: "nginx",
		Reason: "r", ExpiresAt: now.Add(time.Hour).UTC().Format(time.RFC3339)}); err != nil {
		t.Fatal(err)
	}
	if c := securityCheck("c1", now, false); c.State != models.CheckWarn || c.Critical != 0 || c.High != 1 {
		t.Fatalf("after accepting CVE-A = %+v", c)
	}
}

// An accepted risk expires on its own clock: neither the scan nor the
// exceptions file changes, so a cache keyed only on those would keep hiding
// the finding while the Trivy tab already counts it again.
func TestSecurityCheckRecountsWhenAnExceptionExpires(t *testing.T) {
	histHome(t)
	now := time.Now()
	saveFindingScan(t, "scan-exp", now, []models.TrivyVulnerability{
		{VulnerabilityID: "CVE-A", PkgName: "openssl", Severity: "CRITICAL", FixedVersion: "3.1"},
	})
	if _, err := AddTrivyException("c1", models.TrivyException{Kind: "vuln", VulnerabilityID: "CVE-A", ImageRepo: "nginx",
		Reason: "r", ExpiresAt: now.Add(2 * time.Second).UTC().Format(time.RFC3339)}); err != nil {
		t.Fatal(err)
	}
	if c := securityCheck("c1", time.Now(), false); c.Critical != 0 || c.State != models.CheckOK {
		t.Fatalf("while accepted = %+v", c)
	}
	time.Sleep(2500 * time.Millisecond)
	if c := securityCheck("c1", time.Now(), false); c.Critical != 1 || c.State != models.CheckErr {
		t.Fatalf("after the acceptance expired = %+v, want the CVE counted again", c)
	}
}

func TestSecurityCheckStaleScan(t *testing.T) {
	histHome(t)
	now := time.Now()
	saveFindingScan(t, "old-1", now.Add(-8*24*time.Hour), nil)
	if c := securityCheck("c1", now, false); c.State != models.CheckWarn || c.Critical != 0 || c.High != 0 {
		t.Fatalf("an 8-day-old clean scan = %+v, want warn", c)
	}
}

func TestAllChecksUnreachable(t *testing.T) {
	failed := models.ClusterCheck{State: models.CheckUnknown, ErrorCode: "failed"}
	six := []models.ClusterCheck{failed, failed, failed, failed, failed, failed}
	if !allUnreachable(six) {
		t.Fatal("six failed checks = reachable")
	}
	mixed := append([]models.ClusterCheck{}, six[:5]...)
	mixed = append(mixed, models.ClusterCheck{State: models.CheckUnknown, ErrorCode: "forbidden"})
	if allUnreachable(mixed) {
		t.Fatal("a forbidden answer means the API server answered")
	}
	if allUnreachable(nil) {
		t.Fatal("no checks = unreachable")
	}
}
