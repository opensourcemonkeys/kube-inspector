package services_k8sclient

import (
	"errors"
	"testing"

	"kube-ins/internal/models"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

// The runner's own decisions: which lists it makes and how, the fixed check
// order, and that one refused list costs its check and nothing else.

func checkByID(t *testing.T, checks []models.ClusterCheck, id string) models.ClusterCheck {
	t.Helper()
	for _, c := range checks {
		if c.ID == id {
			return c
		}
	}
	t.Fatalf("no %q check in %+v", id, checks)
	return models.ClusterCheck{}
}

func forbid(client *fake.Clientset, resource string) {
	client.PrependReactor("list", resource, func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, apierrors.NewForbidden(schema.GroupResource{Resource: resource}, "", errors.New("RBAC: access denied"))
	})
}

func TestResourceHealthChecksOrderAndContent(t *testing.T) {
	ready := testNode("n1", true)
	dep := testDeployment("api", 1, 1)
	crash := testPod("crash", corev1.PodRunning, corev1.ContainerStatus{Name: "app", State: corev1.ContainerState{
		Waiting: &corev1.ContainerStateWaiting{Reason: "CrashLoopBackOff"},
	}})
	client := fake.NewClientset(&ready, &dep, &crash)

	checks := ResourceHealthChecks(client, healthNow)
	var ids []string
	for _, c := range checks {
		ids = append(ids, c.ID)
	}
	want := []string{"nodes", "workloads", "pods", "jobs", "pvcs", "events"}
	if len(ids) != len(want) {
		t.Fatalf("ids = %v, want %v", ids, want)
	}
	for i := range want {
		if ids[i] != want[i] {
			t.Fatalf("ids = %v, want %v", ids, want)
		}
	}
	if c := checkByID(t, checks, "pods"); c.State != models.CheckErr || c.Problems[0].Name != "crash" {
		t.Fatalf("pods = %+v", c)
	}
	if c := checkByID(t, checks, "nodes"); c.State != models.CheckOK || c.Total != 1 {
		t.Fatalf("nodes = %+v", c)
	}
	if c := checkByID(t, checks, "workloads"); c.State != models.CheckOK || c.Total != 1 {
		t.Fatalf("workloads = %+v", c)
	}
}

func TestResourceHealthChecksForbiddenIsPerCheck(t *testing.T) {
	ready := testNode("n1", true)
	client := fake.NewClientset(&ready)
	forbid(client, "persistentvolumeclaims")

	checks := ResourceHealthChecks(client, healthNow)
	pvcs := checkByID(t, checks, "pvcs")
	if pvcs.State != models.CheckUnknown || pvcs.ErrorCode != "forbidden" || pvcs.Error == "" || pvcs.Problems == nil {
		t.Fatalf("pvcs = %+v", pvcs)
	}
	if nodes := checkByID(t, checks, "nodes"); nodes.State != models.CheckOK {
		t.Fatalf("nodes = %+v — one refused list must not cost the others", nodes)
	}
}

func TestResourceHealthChecksWorkloadsForbiddenIfAnyListIs(t *testing.T) {
	dep := testDeployment("api", 2, 2)
	client := fake.NewClientset(&dep)
	forbid(client, "daemonsets")

	w := checkByID(t, ResourceHealthChecks(client, healthNow), "workloads")
	if w.State != models.CheckUnknown || w.ErrorCode != "forbidden" || w.Total != 0 {
		t.Fatalf("workloads = %+v — a partial count would read as healthy", w)
	}
}

func TestResourceHealthChecksListOptions(t *testing.T) {
	client := fake.NewClientset()
	seen := map[string]metav1.ListOptions{}
	client.PrependReactor("list", "*", func(a k8stesting.Action) (bool, runtime.Object, error) {
		seen[a.GetResource().Resource] = a.(k8stesting.ListActionImpl).GetListOptions()
		return false, nil, nil
	})
	ResourceHealthChecks(client, healthNow)
	for _, r := range []string{"nodes", "deployments", "statefulsets", "daemonsets", "pods", "jobs", "persistentvolumeclaims", "events"} {
		opts, ok := seen[r]
		if !ok {
			t.Fatalf("%s was not listed (seen %v)", r, seen)
		}
		if opts.ResourceVersion != "0" {
			t.Errorf("%s: resourceVersion = %q, want \"0\" (watch cache)", r, opts.ResourceVersion)
		}
	}
	if seen["events"].FieldSelector != "type=Warning" {
		t.Errorf("events field selector = %q", seen["events"].FieldSelector)
	}
}

func TestCertHealthCheckListsTLSOnly(t *testing.T) {
	client := fake.NewClientset()
	var opts metav1.ListOptions
	client.PrependReactor("list", "secrets", func(a k8stesting.Action) (bool, runtime.Object, error) {
		opts = a.(k8stesting.ListActionImpl).GetListOptions()
		return false, nil, nil
	})
	if c := CertHealthCheck(client, healthNow); c.ID != "tls" || c.State != models.CheckOK {
		t.Fatalf("empty = %+v", c)
	}
	if opts.FieldSelector != "type=kubernetes.io/tls" || opts.ResourceVersion != "0" {
		t.Fatalf("options = %+v", opts)
	}

	broken := fake.NewClientset()
	broken.PrependReactor("list", "secrets", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, errors.New("connection refused")
	})
	if c := CertHealthCheck(broken, healthNow); c.State != models.CheckUnknown || c.ErrorCode != "failed" || c.Error == "" {
		t.Fatalf("failed = %+v", c)
	}
}
