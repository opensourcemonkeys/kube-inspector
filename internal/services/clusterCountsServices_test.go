package services_k8sclient

import (
	"context"
	"errors"
	"testing"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

// countAll is the only part of the counts path with a decision in it, and
// getting it wrong under-reports a production cluster silently. A fake
// `listPage` covers the three branches without a cluster.

func TestCountAllUnpaginatedResponseIsTheWholeCollection(t *testing.T) {
	page := func(_ context.Context, _ metav1.ListOptions) (metav1.ListMeta, int, error) {
		return metav1.ListMeta{}, 3, nil
	}
	got, err := countAll(context.Background(), page)
	if err != nil {
		t.Fatalf("countAll: %v", err)
	}
	if got != 3 {
		t.Fatalf("count = %d, want 3", got)
	}
}

func TestCountAllUsesRemainingItemCount(t *testing.T) {
	remaining := int64(41)
	calls := 0
	page := func(_ context.Context, opts metav1.ListOptions) (metav1.ListMeta, int, error) {
		calls++
		if opts.Limit != countProbeLimit {
			t.Fatalf("probe limit = %d, want %d", opts.Limit, countProbeLimit)
		}
		return metav1.ListMeta{Continue: "next", RemainingItemCount: &remaining}, 1, nil
	}
	got, err := countAll(context.Background(), page)
	if err != nil {
		t.Fatalf("countAll: %v", err)
	}
	if got != 42 {
		t.Fatalf("count = %d, want 42", got)
	}
	if calls != 1 {
		t.Fatalf("calls = %d, want 1 — the remaining count makes a second list pointless", calls)
	}
}

func TestCountAllFallsBackToFullListWhenRemainingIsAbsent(t *testing.T) {
	calls := 0
	page := func(_ context.Context, opts metav1.ListOptions) (metav1.ListMeta, int, error) {
		calls++
		if opts.Limit == 0 {
			return metav1.ListMeta{}, 7, nil
		}
		// Paginated, but the server declined to say how much is left.
		return metav1.ListMeta{Continue: "next"}, 1, nil
	}
	got, err := countAll(context.Background(), page)
	if err != nil {
		t.Fatalf("countAll: %v", err)
	}
	if got != 7 {
		t.Fatalf("count = %d, want 7", got)
	}
	if calls != 2 {
		t.Fatalf("calls = %d, want 2 (probe + full list)", calls)
	}
}

func TestCountAllPropagatesListError(t *testing.T) {
	want := errors.New("forbidden")
	page := func(_ context.Context, _ metav1.ListOptions) (metav1.ListMeta, int, error) {
		return metav1.ListMeta{}, 0, want
	}
	if _, err := countAll(context.Background(), page); !errors.Is(err, want) {
		t.Fatalf("err = %v, want %v", err, want)
	}
}

// A user who may not list Nodes cluster-wide still gets the other tiles: the
// refused one is -1 (shown as "—"), not a failed call that blanks the screen.
func TestGetClusterCountsForbiddenTileIsMinusOne(t *testing.T) {
	p1 := testPod("a", corev1.PodRunning)
	p2 := testPod("b", corev1.PodRunning)
	client := fake.NewClientset(&p1, &p2)
	forbid(client, "nodes")

	counts, err := GetClusterCounts(client)
	if err != nil {
		t.Fatalf("GetClusterCounts: %v", err)
	}
	if counts.Pods != 2 || counts.Nodes != -1 {
		t.Fatalf("counts = %+v, want pods 2 and nodes -1", counts)
	}

	broken := fake.NewClientset()
	broken.PrependReactor("list", "services", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, errors.New("connection refused")
	})
	if _, err := GetClusterCounts(broken); err == nil {
		t.Fatal("a non-permission failure must still fail the call")
	}
}
