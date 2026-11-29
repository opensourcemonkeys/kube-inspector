package services_k8sclient

import (
	"sort"
	"time"

	"kube-ins/internal/models"

	appsv1 "k8s.io/api/apps/v1"
	batchv1 "k8s.io/api/batch/v1"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

// Overview health checklist: one pure classifier per check (lists in, one
// ClusterCheck out), so every decision is testable without a cluster. Where a
// problem is one the Resource Graph also draws, the classifier reuses the
// graph's own diagnosis — graphHosts, podWarnings/podWarningLevel, eventTime —
// so the two screens never describe one object differently.

// healthProblemCap is how many problems one open check lists. The rest are
// counted in More and reached through the check's own list view.
const healthProblemCap = 10

// finishCheck orders problems worst first (keeping the caller's order within a
// severity), caps them and rates the check by its worst problem.
func finishCheck(id string, total, healthy int, problems []models.ClusterProblem) models.ClusterCheck {
	sorted := append([]models.ClusterProblem{}, problems...)
	sort.SliceStable(sorted, func(i, j int) bool {
		return sorted[i].Severity == models.CheckErr && sorted[j].Severity != models.CheckErr
	})
	c := models.ClusterCheck{ID: id, State: models.CheckOK, Total: total, Healthy: healthy, Problems: sorted}
	if len(sorted) > 0 {
		c.State = sorted[0].Severity
	}
	if len(sorted) > healthProblemCap {
		c.More = len(sorted) - healthProblemCap
		c.Problems = sorted[:healthProblemCap]
	}
	return c
}

// classifyNodes: one problem per node with something wrong, coded and rated
// exactly as the Resource Graph's host lane rates it (NotReady is an error, a
// pressure condition or a cordon a warning). Healthy counts Ready nodes, which
// is what the "3/3 Ready" summary claims.
func classifyNodes(nodes []corev1.Node) models.ClusterCheck {
	var problems []models.ClusterProblem
	ready := 0
	for _, h := range graphHosts(nodes) {
		if h.Ready {
			ready++
		}
		if len(h.Issues) == 0 {
			continue
		}
		worst := worstIssue(h.Issues)
		problems = append(problems, models.ClusterProblem{
			Severity: worst.Level, Code: worst.Code, Kind: "Node", Name: h.Name,
		})
	}
	return finishCheck("nodes", len(nodes), ready, problems)
}

// classifyPVCs: a Pending claim is a warning (it may still bind), a Lost one an
// error — the same levels the Resource Graph uses.
func classifyPVCs(pvcs []corev1.PersistentVolumeClaim) models.ClusterCheck {
	var problems []models.ClusterProblem
	bound := 0
	for _, p := range pvcs {
		pr := models.ClusterProblem{Kind: "PersistentVolumeClaim", Namespace: p.Namespace, Name: p.Name}
		switch p.Status.Phase {
		case corev1.ClaimBound:
			bound++
			continue
		case corev1.ClaimPending:
			pr.Severity, pr.Code = models.CheckWarn, "pvcPending"
		case corev1.ClaimLost:
			pr.Severity, pr.Code = models.CheckErr, "pvcLost"
		default:
			continue
		}
		problems = append(problems, pr)
	}
	return finishCheck("pvcs", len(pvcs), bound, problems)
}

// classifyWorkloads: controllers with fewer ready replicas than they want. A
// Deployment whose rollout passed its progress deadline is an error — it will
// not get better by waiting; anything else short of its target is a warning,
// because a rollout in progress looks exactly like that for a while. A
// workload scaled to zero is neither counted nor judged.
func classifyWorkloads(deps []appsv1.Deployment, sts []appsv1.StatefulSet, dss []appsv1.DaemonSet) models.ClusterCheck {
	var problems []models.ClusterProblem
	total, healthy := 0, 0
	judge := func(kind, ns, name string, ready, want int32, stuck bool) {
		if want <= 0 {
			return
		}
		total++
		pr := models.ClusterProblem{Kind: kind, Namespace: ns, Name: name, Count: int(ready), Want: int(want)}
		switch {
		case stuck:
			pr.Severity, pr.Code = models.CheckErr, "workload.progressDeadline"
		case ready < want:
			pr.Severity, pr.Code = models.CheckWarn, "workload.unavailable"
		default:
			healthy++
			return
		}
		problems = append(problems, pr)
	}
	for _, d := range deps {
		stuck := false
		for _, c := range d.Status.Conditions {
			if c.Type == appsv1.DeploymentProgressing && c.Reason == "ProgressDeadlineExceeded" {
				stuck = true
			}
		}
		judge("Deployment", d.Namespace, d.Name, d.Status.AvailableReplicas, replicasOf(d.Spec.Replicas), stuck)
	}
	for _, s := range sts {
		judge("StatefulSet", s.Namespace, s.Name, s.Status.ReadyReplicas, replicasOf(s.Spec.Replicas), false)
	}
	for _, d := range dss {
		judge("DaemonSet", d.Namespace, d.Name, d.Status.NumberReady, d.Status.DesiredNumberScheduled, false)
	}
	return finishCheck("workloads", total, healthy, problems)
}

// replicasOf reads spec.replicas the way the API server defaults it.
func replicasOf(r *int32) int32 {
	if r == nil {
		return 1
	}
	return *r
}

// classifyPods: the Pods list's own diagnosis (podWarnings), rated by the
// Resource Graph's table (podWarningLevel), one problem per pod — its worst
// warning. A pod that ran to completion is not judged, and a failed pod that
// belongs to a Job is left to the jobs check, so one failure is not reported
// twice.
func classifyPods(pods []corev1.Pod, now time.Time) models.ClusterCheck {
	var problems []models.ClusterProblem
	total := 0
	for _, p := range pods {
		if p.Status.Phase == corev1.PodSucceeded {
			continue
		}
		if p.Status.Phase == corev1.PodFailed {
			if owner := metav1.GetControllerOf(&p); owner != nil && owner.Kind == "Job" {
				continue
			}
		}
		total++
		warnings := podWarnings(p, now)
		if len(warnings) == 0 {
			continue
		}
		worst, level := warnings[0], ""
		for _, w := range warnings {
			if l := podLevel(w.Code); rank(l) > rank(level) {
				worst, level = w, l
			}
		}
		problems = append(problems, models.ClusterProblem{
			Severity: level, Code: "pod." + worst.Code, Kind: "Pod", Namespace: p.Namespace, Name: p.Name,
			Container: worst.Container, Reason: worst.Reason, Message: worst.Message,
		})
	}
	return finishCheck("pods", total, total-len(problems), problems)
}

// podLevel is podWarningLevel with the graph's default for a code it does not
// list.
func podLevel(code string) string {
	if l := podWarningLevel[code]; l != "" {
		return l
	}
	return levelWarn
}

// jobFailureWindow: how long a failed standalone Job is still news. A CronJob
// has no such window — its latest finished run says whether it works now, and
// a weekly job that failed 30 hours ago is still broken.
const jobFailureWindow = 24 * time.Hour

// jobFinish is when and how a Job ended; ok is false while it still runs.
func jobFinish(j batchv1.Job) (cond batchv1.JobCondition, failed, ok bool) {
	for _, c := range j.Status.Conditions {
		if c.Status != corev1.ConditionTrue {
			continue
		}
		switch c.Type {
		case batchv1.JobFailed:
			return c, true, true
		case batchv1.JobComplete:
			return c, false, true
		}
	}
	return batchv1.JobCondition{}, false, false
}

// classifyJobs: failed Jobs worth looking at. A CronJob's Jobs are judged by
// its latest finished run alone and reported under the CronJob's name (the
// object a person would fix); a later success clears an earlier failure.
func classifyJobs(jobs []batchv1.Job, now time.Time) models.ClusterCheck {
	type run struct {
		job  batchv1.Job
		cond batchv1.JobCondition
		fail bool
	}
	latest := map[string]run{} // namespace/cronjob -> latest finished run
	var problems []models.ClusterProblem
	total := 0
	failure := func(kind, ns, name string, c batchv1.JobCondition) models.ClusterProblem {
		return models.ClusterProblem{
			Severity: models.CheckErr, Code: "job.failed", Kind: kind, Namespace: ns, Name: name,
			Reason: c.Reason, Message: c.Message, At: c.LastTransitionTime.UTC().Format(time.RFC3339),
		}
	}
	for _, j := range jobs {
		cond, failed, finished := jobFinish(j)
		if !finished {
			continue
		}
		if owner := metav1.GetControllerOf(&j); owner != nil && owner.Kind == "CronJob" {
			key := j.Namespace + "/" + owner.Name
			if prev, seen := latest[key]; !seen || cond.LastTransitionTime.After(prev.cond.LastTransitionTime.Time) {
				latest[key] = run{job: j, cond: cond, fail: failed}
			}
			continue
		}
		if now.Sub(cond.LastTransitionTime.Time) > jobFailureWindow {
			continue
		}
		total++
		if failed {
			problems = append(problems, failure("Job", j.Namespace, j.Name, cond))
		}
	}
	for _, r := range latest {
		total++
		if r.fail {
			problems = append(problems, failure("CronJob", r.job.Namespace, metav1.GetControllerOf(&r.job).Name, r.cond))
		}
	}
	// Newest failure first; map order must not leak into the screen.
	sort.SliceStable(problems, func(i, j int) bool {
		if problems[i].At != problems[j].At {
			return problems[i].At > problems[j].At
		}
		return problems[i].Namespace+"/"+problems[i].Name < problems[j].Namespace+"/"+problems[j].Name
	})
	return finishCheck("jobs", total, total-len(problems), problems)
}

// eventHealthWindow: how far back a Warning event still counts as "now" on the
// Overview. Wider than the Resource Graph's per-object window, because this is
// the one place a person scans the whole cluster's recent trouble.
const eventHealthWindow = time.Hour

// classifyEvents: recent Warning events grouped by reason, most frequent
// first. Each group names the object of its latest event, the way the Events
// list would lead with it. Events are noisy, so they never raise a check
// above a warning.
func classifyEvents(events []corev1.Event, now time.Time) models.ClusterCheck {
	type group struct {
		count int
		last  time.Time
		ev    *corev1.Event
	}
	groups := map[string]*group{}
	var order []string
	for i := range events {
		ev := &events[i]
		if ev.Type != corev1.EventTypeWarning {
			continue
		}
		last := eventTime(ev)
		if last.IsZero() || now.Sub(last) > eventHealthWindow {
			continue
		}
		count := int(ev.Count)
		if ev.Series != nil && int(ev.Series.Count) > count {
			count = int(ev.Series.Count)
		}
		if count < 1 {
			count = 1
		}
		g := groups[ev.Reason]
		if g == nil {
			g = &group{}
			groups[ev.Reason] = g
			order = append(order, ev.Reason)
		}
		g.count += count
		if g.ev == nil || !last.Before(g.last) {
			g.last, g.ev = last, ev
		}
	}
	sort.SliceStable(order, func(i, j int) bool { return groups[order[i]].count > groups[order[j]].count })
	problems := make([]models.ClusterProblem, 0, len(order))
	for _, reason := range order {
		g := groups[reason]
		msg := g.ev.Message
		if r := []rune(msg); len(r) > maxEventMessage {
			msg = string(r[:maxEventMessage]) + "…"
		}
		obj := g.ev.InvolvedObject
		problems = append(problems, models.ClusterProblem{
			Severity: models.CheckWarn, Code: "event.warning", Kind: obj.Kind, Namespace: obj.Namespace, Name: obj.Name,
			Reason: reason, Message: msg, Count: g.count, At: g.last.UTC().Format(time.RFC3339),
		})
	}
	return finishCheck("events", len(order), 0, problems)
}

// certExpiryWarn: how soon an expiring certificate becomes a warning — enough
// lead time to renew one by hand.
const certExpiryWarn = 30 * 24 * time.Hour

// certWarnWithin is how close to expiry a certificate may get before it is a
// warning: certExpiryWarn, or a third of its lifetime when that is shorter.
// cert-manager renews at two thirds of the lifetime by default, so a
// short-lived, rotated certificate past that point is one whose renewal did
// not happen — and one before it is simply young, not expiring.
func certWarnWithin(notBefore, notAfter time.Time) time.Duration {
	if third := notAfter.Sub(notBefore) / 3; third > 0 && third < certExpiryWarn {
		return third
	}
	return certExpiryWarn
}

// classifyCerts: kubernetes.io/tls Secrets whose leaf certificate has expired,
// expires within certWarnWithin, or cannot be read. Only names and dates leave
// this function; the Secret's data never does.
func classifyCerts(secrets []corev1.Secret, now time.Time) models.ClusterCheck {
	type dated struct {
		p        models.ClusterProblem
		notAfter time.Time
	}
	var expiring, unreadable []models.ClusterProblem
	var byDate []dated
	total, healthy := 0, 0
	var nearest *int
	for _, s := range secrets {
		if s.Type != corev1.SecretTypeTLS {
			continue
		}
		total++
		base := models.ClusterProblem{Kind: "Secret", Namespace: s.Namespace, Name: s.Name}
		cert, err := firstCertificate(s.Data[corev1.TLSCertKey])
		if err != nil {
			base.Severity, base.Code = models.CheckWarn, "cert.unreadable"
			unreadable = append(unreadable, base)
			continue
		}
		left := cert.NotAfter.Sub(now)
		if left >= 0 {
			if days := int(left / (24 * time.Hour)); nearest == nil || days < *nearest {
				nearest = &days
			}
		}
		if left > certWarnWithin(cert.NotBefore, cert.NotAfter) {
			healthy++
			continue
		}
		base.At = cert.NotAfter.UTC().Format(time.RFC3339)
		base.Message = cert.Subject.CommonName
		if len(cert.DNSNames) > 0 {
			base.Message = cert.DNSNames[0]
		}
		base.Severity, base.Code = models.CheckWarn, "cert.expiring"
		if left < 0 {
			base.Severity, base.Code = models.CheckErr, "cert.expired"
		}
		byDate = append(byDate, dated{base, cert.NotAfter})
	}
	sort.SliceStable(byDate, func(i, j int) bool { return byDate[i].notAfter.Before(byDate[j].notAfter) })
	for _, d := range byDate {
		expiring = append(expiring, d.p)
	}
	c := finishCheck("tls", total, healthy, append(expiring, unreadable...))
	c.NearestDays = nearest
	return c
}
