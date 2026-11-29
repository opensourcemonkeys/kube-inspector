package business

import (
	"fmt"
	"os"
	"strconv"
	"sync"
	"time"

	"kube-ins/internal/models"
	repository "kube-ins/internal/repository"
	"kube-ins/internal/safego"
	services "kube-ins/internal/services"
)

// Overview health checklist. The resource checks are services' job; this file
// adds what services cannot know — the security check, read from the saved
// Trivy history on disk — and the caching that keeps a 30s poll cheap.
//
// No build tag and no Trivy import: the history and view code it reads
// (trivyHistory.go, services/trivyView.go) is pure, and the TUI binary, built
// with -tags tui, links this file too.

// certHealthTTL: certificates change on a scale of days and listing every TLS
// Secret is the most expensive list the checklist makes, so the tls check is
// served from cache for this long. "Check now" (force) bypasses it.
const certHealthTTL = 10 * time.Minute

// securityStaleAfter: a scan older than this is reported as a warning even
// when it found nothing — new CVEs are published against old images daily.
const securityStaleAfter = 7 * 24 * time.Hour

type certCacheEntry struct {
	check models.ClusterCheck
	at    time.Time
}

var certCache = struct {
	sync.Mutex
	m map[string]certCacheEntry
}{m: map[string]certCacheEntry{}}

// cachedCertCheck returns the cluster's tls check, running it at most once per
// certHealthTTL unless force is set. A check that could not run is never kept:
// the next poll tries again instead of repeating "No permission" for minutes
// after the permission was granted.
func cachedCertCheck(cluster string, now time.Time, force bool, run func() models.ClusterCheck) models.ClusterCheck {
	certCache.Lock()
	e, ok := certCache.m[cluster]
	certCache.Unlock()
	if ok && !force && now.Sub(e.at) < certHealthTTL {
		return e.check
	}
	c := run()
	certCache.Lock()
	if c.State == models.CheckUnknown {
		delete(certCache.m, cluster)
	} else {
		certCache.m[cluster] = certCacheEntry{check: c, at: now}
	}
	certCache.Unlock()
	return c
}

type securityCacheEntry struct {
	key            string
	critical, high int
	scannedAt      string
	// validUntil is when the earliest accepted risk in force expires. The
	// view stops applying it then, with no change to the scan or to the
	// exceptions file, so the counts must be recomputed on their own clock.
	validUntil time.Time
}

// nextExceptionExpiry is the earliest expiry after now among the cluster's
// accepted risks, or the zero time when none will expire.
func nextExceptionExpiry(cluster string, now time.Time) time.Time {
	list, err := ListTrivyExceptions(cluster)
	if err != nil {
		return time.Time{}
	}
	var next time.Time
	for _, e := range list {
		at, err := time.Parse(time.RFC3339, e.ExpiresAt)
		if err != nil || !at.After(now) {
			continue
		}
		if next.IsZero() || at.Before(next) {
			next = at
		}
	}
	return next
}

var securityCache = struct {
	sync.Mutex
	m map[string]securityCacheEntry
}{m: map[string]securityCacheEntry{}}

// exceptionsStamp identifies the current version of a cluster's accepted
// risks, so a cached count is dropped the moment one is added or removed.
func exceptionsStamp(cluster string) string {
	path, err := trivyExceptionsPath(cluster)
	if err != nil {
		return "?"
	}
	fi, err := os.Stat(path)
	if err != nil {
		return "0"
	}
	return strconv.FormatInt(fi.ModTime().UnixNano(), 10) + "/" + strconv.FormatInt(fi.Size(), 10)
}

// securityCheck reports the cluster's newest saved Trivy scan with accepted
// risks applied — the counts the Trivy Summary's headline shows (critical and
// high across vulnerabilities, misconfigurations and secrets), not the
// sidecar's, which are fixed when the scan is written. Computing the view
// reads the whole scan record, so the counts are cached by (scan, exceptions
// version) until the next accepted risk expires.
func securityCheck(cluster string, now time.Time, force bool) models.ClusterCheck {
	c := models.ClusterCheck{ID: "security", State: models.CheckIdle, Problems: []models.ClusterProblem{}}
	scans, err := ListTrivyScans(cluster)
	if err != nil {
		c.State, c.ErrorCode, c.Error = models.CheckUnknown, "failed", err.Error()
		return c
	}
	if len(scans) == 0 {
		return c
	}
	id := scans[0].ID
	key := id + "|" + exceptionsStamp(cluster)

	securityCache.Lock()
	e, ok := securityCache.m[cluster]
	securityCache.Unlock()
	expired := !e.validUntil.IsZero() && !now.Before(e.validUntil)
	if !ok || force || e.key != key || expired {
		view, err := GetTrivyScanView(cluster, id, "")
		if err != nil {
			c.State, c.ErrorCode, c.Error = models.CheckUnknown, "failed", err.Error()
			return c
		}
		s := view.Summary
		e = securityCacheEntry{
			key:        key,
			critical:   s.Vulns["CRITICAL"] + s.Misconfigs["CRITICAL"] + s.Secrets["CRITICAL"],
			high:       s.Vulns["HIGH"] + s.Misconfigs["HIGH"] + s.Secrets["HIGH"],
			scannedAt:  view.FinishedAt,
			validUntil: nextExceptionExpiry(cluster, now),
		}
		securityCache.Lock()
		securityCache.m[cluster] = e
		securityCache.Unlock()
	}

	c.Critical, c.High, c.ScannedAt = e.critical, e.high, e.scannedAt
	stale := false
	if at, err := time.Parse(time.RFC3339, e.scannedAt); err == nil {
		stale = now.Sub(at) > securityStaleAfter
	}
	switch {
	case c.Critical > 0:
		c.State = models.CheckErr
	case c.High > 0 || stale:
		c.State = models.CheckWarn
	default:
		c.State = models.CheckOK
	}
	return c
}

// allUnreachable: every resource check failed for a reason other than
// permission. The API server never answered, so the screen shows one honest
// connection error instead of six rows saying the same thing. A Forbidden
// answer is an answer, and so does not count.
func allUnreachable(checks []models.ClusterCheck) bool {
	if len(checks) == 0 {
		return false
	}
	for _, c := range checks {
		if c.ErrorCode != "failed" {
			return false
		}
	}
	return true
}

// GetClusterHealth is the Overview checklist for one cluster, in its fixed
// order: nodes, workloads, pods, jobs, pvcs, events, tls, security. force
// ("Check now") bypasses the tls and security caches.
func GetClusterHealth(clusterName string, force bool) (models.ClusterHealth, error) {
	client, err := repository.NewK8sClientForCluster(clusterName)
	if err != nil {
		return models.ClusterHealth{}, fmt.Errorf("connect to cluster %q: %w", clusterName, err)
	}
	now := time.Now()

	tls := models.ClusterCheck{ID: "tls", State: models.CheckUnknown, ErrorCode: "failed", Error: "check did not finish", Problems: []models.ClusterProblem{}}
	var wg sync.WaitGroup
	wg.Add(1)
	safego.Go("business.clusterhealth.tls", func() {
		defer wg.Done()
		tls = cachedCertCheck(clusterName, now, force, func() models.ClusterCheck {
			return services.CertHealthCheck(client, now)
		})
	})
	resource := services.ResourceHealthChecks(client, now)
	wg.Wait()

	if allUnreachable(resource) {
		return models.ClusterHealth{}, fmt.Errorf("check cluster %q: %s", clusterName, resource[0].Error)
	}
	checks := append(resource, tls, securityCheck(clusterName, now, force))
	return models.ClusterHealth{CheckedAt: now.UTC().Format(time.RFC3339), Checks: checks}, nil
}
