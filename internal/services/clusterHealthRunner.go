package services_k8sclient

import (
	"context"
	"sync"
	"time"

	"kube-ins/internal/models"
	"kube-ins/internal/safego"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
)

// healthTimeout bounds one round of checks, like countsTimeout does the tile
// row: an Overview that takes longer than this is one nobody is waiting on.
const healthTimeout = 20 * time.Second

// healthList: every health list is served from the API server's watch cache
// (ResourceVersion "0") rather than a quorum read from etcd. The checklist
// polls every 30s; a few seconds of staleness is the right trade for not
// putting a full etcd read of every pod on the cluster that often.
func healthList(fieldSelector string) metav1.ListOptions {
	return metav1.ListOptions{ResourceVersion: "0", FieldSelector: fieldSelector}
}

// healthCheckError is a check that could not run. Forbidden is told apart
// because it is the common, expected case — a user who may not list Secrets
// or Nodes cluster-wide — and reads as "No permission", not as a fault.
func healthCheckError(id string, err error) models.ClusterCheck {
	code := "failed"
	if apierrors.IsForbidden(err) {
		code = "forbidden"
	}
	return models.ClusterCheck{ID: id, State: models.CheckUnknown, ErrorCode: code, Error: err.Error(), Problems: []models.ClusterProblem{}}
}

// firstError prefers a Forbidden error, so a check made of several lists says
// "No permission" when that is the reason, whatever order the lists failed in.
func firstError(errs ...error) error {
	var first error
	for _, err := range errs {
		if err == nil {
			continue
		}
		if apierrors.IsForbidden(err) {
			return err
		}
		if first == nil {
			first = err
		}
	}
	return first
}

// ResourceHealthChecks runs the six Kubernetes resource checks of the Overview
// checklist concurrently and returns them in their fixed order: nodes,
// workloads, pods, jobs, pvcs, events. Each check writes its own slot and fails
// on its own — a refused list costs that row, never the screen.
func ResourceHealthChecks(client kubernetes.Interface, now time.Time) []models.ClusterCheck {
	ctx, cancel := context.WithTimeout(context.Background(), healthTimeout)
	defer cancel()

	runs := []struct {
		id  string
		run func() models.ClusterCheck
	}{
		{"nodes", func() models.ClusterCheck {
			l, err := client.CoreV1().Nodes().List(ctx, healthList(""))
			if err != nil {
				return healthCheckError("nodes", err)
			}
			return classifyNodes(l.Items)
		}},
		{"workloads", func() models.ClusterCheck {
			deps, errD := client.AppsV1().Deployments("").List(ctx, healthList(""))
			sts, errS := client.AppsV1().StatefulSets("").List(ctx, healthList(""))
			dss, errDS := client.AppsV1().DaemonSets("").List(ctx, healthList(""))
			if err := firstError(errD, errS, errDS); err != nil {
				return healthCheckError("workloads", err)
			}
			return classifyWorkloads(deps.Items, sts.Items, dss.Items)
		}},
		{"pods", func() models.ClusterCheck {
			l, err := client.CoreV1().Pods("").List(ctx, healthList(""))
			if err != nil {
				return healthCheckError("pods", err)
			}
			return classifyPods(l.Items, now)
		}},
		{"jobs", func() models.ClusterCheck {
			l, err := client.BatchV1().Jobs("").List(ctx, healthList(""))
			if err != nil {
				return healthCheckError("jobs", err)
			}
			return classifyJobs(l.Items, now)
		}},
		{"pvcs", func() models.ClusterCheck {
			l, err := client.CoreV1().PersistentVolumeClaims("").List(ctx, healthList(""))
			if err != nil {
				return healthCheckError("pvcs", err)
			}
			return classifyPVCs(l.Items)
		}},
		{"events", func() models.ClusterCheck {
			l, err := client.CoreV1().Events("").List(ctx, healthList("type=Warning"))
			if err != nil {
				return healthCheckError("events", err)
			}
			return classifyEvents(l.Items, now)
		}},
	}

	out := make([]models.ClusterCheck, len(runs))
	var wg sync.WaitGroup
	for i, r := range runs {
		wg.Add(1)
		// safego per the project rule; the check's own defer releases the
		// WaitGroup before safego's recover runs. A panicking check leaves its
		// slot as a failed check rather than an empty row.
		out[i] = models.ClusterCheck{ID: r.id, State: models.CheckUnknown, ErrorCode: "failed", Error: "check did not finish", Problems: []models.ClusterProblem{}}
		safego.Go("services.clusterhealth."+r.id, func() {
			defer wg.Done()
			out[i] = r.run()
		})
	}
	wg.Wait()
	return out
}

// CertHealthCheck is the tls check: kubernetes.io/tls Secrets cluster-wide,
// filtered on the server so other Secrets are never transferred. It is apart
// from ResourceHealthChecks because the business layer caches it for minutes.
func CertHealthCheck(client kubernetes.Interface, now time.Time) models.ClusterCheck {
	ctx, cancel := context.WithTimeout(context.Background(), healthTimeout)
	defer cancel()
	l, err := client.CoreV1().Secrets("").List(ctx, healthList("type=kubernetes.io/tls"))
	if err != nil {
		return healthCheckError("tls", err)
	}
	return classifyCerts(l.Items, now)
}
