package services_k8sclient

import (
	"sort"

	"kube-ins/internal/models"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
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
