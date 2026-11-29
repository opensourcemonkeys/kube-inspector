package services_k8sclient

import (
	"testing"

	"kube-ins/internal/models"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

// The classifiers are the part of the Overview health checklist with every
// decision in it, so they are tested without a client: lists in, one check out.

func TestFinishCheckOrdersCapsAndRates(t *testing.T) {
	var problems []models.ClusterProblem
	for i := 0; i < 12; i++ {
		problems = append(problems, models.ClusterProblem{Severity: models.CheckWarn, Name: "w"})
	}
	problems = append(problems, models.ClusterProblem{Severity: models.CheckErr, Name: "e"})

	c := finishCheck("pods", 20, 7, problems)
	if c.ID != "pods" || c.Total != 20 || c.Healthy != 7 {
		t.Fatalf("header = %+v", c)
	}
	if len(c.Problems) != healthProblemCap || c.More != 3 {
		t.Fatalf("problems = %d, more = %d; want %d and 3", len(c.Problems), c.More, healthProblemCap)
	}
	if c.Problems[0].Severity != models.CheckErr || c.State != models.CheckErr {
		t.Fatalf("worst first: first = %+v, state = %q", c.Problems[0], c.State)
	}

	ok := finishCheck("nodes", 3, 3, nil)
	if ok.State != models.CheckOK || ok.Problems == nil || len(ok.Problems) != 0 || ok.More != 0 {
		t.Fatalf("no problems = %+v", ok)
	}

	warn := finishCheck("pvcs", 2, 1, []models.ClusterProblem{{Severity: models.CheckWarn}})
	if warn.State != models.CheckWarn {
		t.Fatalf("warn only: state = %q", warn.State)
	}
}

func testNode(name string, ready bool, conds ...corev1.NodeCondition) corev1.Node {
	status := corev1.ConditionFalse
	if ready {
		status = corev1.ConditionTrue
	}
	n := corev1.Node{ObjectMeta: metav1.ObjectMeta{Name: name}}
	n.Status.Conditions = append([]corev1.NodeCondition{{Type: corev1.NodeReady, Status: status}}, conds...)
	return n
}

func TestClassifyNodes(t *testing.T) {
	b := testNode("b", false)
	b.Spec.Unschedulable = true
	nodes := []corev1.Node{
		testNode("a", true),
		b,
		testNode("c", true, corev1.NodeCondition{Type: corev1.NodeMemoryPressure, Status: corev1.ConditionTrue}),
	}

	c := classifyNodes(nodes)
	if c.ID != "nodes" || c.Total != 3 || c.Healthy != 2 || c.State != models.CheckErr {
		t.Fatalf("check = %+v", c)
	}
	if len(c.Problems) != 2 {
		t.Fatalf("problems = %+v, want one per node with issues", c.Problems)
	}
	want := models.ClusterProblem{Code: "host.notReady", Severity: models.CheckErr, Kind: "Node", Name: "b", Namespace: ""}
	if got := c.Problems[0]; got.Code != want.Code || got.Severity != want.Severity || got.Kind != want.Kind || got.Name != want.Name || got.Namespace != "" {
		t.Fatalf("problems[0] = %+v, want %+v", got, want)
	}
	if c.Problems[1].Code != "host.memoryPressure" || c.Problems[1].Name != "c" {
		t.Fatalf("problems[1] = %+v", c.Problems[1])
	}
}

func testPVC(name string, phase corev1.PersistentVolumeClaimPhase) corev1.PersistentVolumeClaim {
	p := corev1.PersistentVolumeClaim{ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: "data"}}
	p.Status.Phase = phase
	return p
}

func TestClassifyPVCs(t *testing.T) {
	c := classifyPVCs([]corev1.PersistentVolumeClaim{
		testPVC("bound", corev1.ClaimBound),
		testPVC("pending", corev1.ClaimPending),
		testPVC("lost", corev1.ClaimLost),
	})
	if c.ID != "pvcs" || c.Total != 3 || c.Healthy != 1 || c.State != models.CheckErr {
		t.Fatalf("check = %+v", c)
	}
	if c.Problems[0].Code != "pvcLost" || c.Problems[0].Name != "lost" || c.Problems[0].Kind != "PersistentVolumeClaim" || c.Problems[0].Namespace != "data" {
		t.Fatalf("problems[0] = %+v", c.Problems[0])
	}
	if c.Problems[1].Code != "pvcPending" || c.Problems[1].Severity != models.CheckWarn {
		t.Fatalf("problems[1] = %+v", c.Problems[1])
	}
}
