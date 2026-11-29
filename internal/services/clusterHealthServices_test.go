package services_k8sclient

import (
	"testing"
	"time"

	"kube-ins/internal/models"

	appsv1 "k8s.io/api/apps/v1"
	batchv1 "k8s.io/api/batch/v1"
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

func testDeployment(name string, want, available int32, conds ...appsv1.DeploymentCondition) appsv1.Deployment {
	d := appsv1.Deployment{ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: "web"}}
	d.Spec.Replicas = int32p(want)
	d.Status.AvailableReplicas = available
	d.Status.Conditions = conds
	return d
}

func testStatefulSet(name string, want, ready int32) appsv1.StatefulSet {
	s := appsv1.StatefulSet{ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: "data"}}
	s.Spec.Replicas = int32p(want)
	s.Status.ReadyReplicas = ready
	return s
}

func testDaemonSet(name string, desired, ready int32) appsv1.DaemonSet {
	d := appsv1.DaemonSet{ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: "kube-system"}}
	d.Status.DesiredNumberScheduled = desired
	d.Status.NumberReady = ready
	return d
}

func TestClassifyWorkloads(t *testing.T) {
	stuck := appsv1.DeploymentCondition{Type: appsv1.DeploymentProgressing, Status: corev1.ConditionFalse, Reason: "ProgressDeadlineExceeded"}
	c := classifyWorkloads(
		[]appsv1.Deployment{
			testDeployment("api", 3, 3),
			testDeployment("frontend", 3, 2),
			testDeployment("broken", 1, 0, stuck),
		},
		[]appsv1.StatefulSet{testStatefulSet("db", 2, 1)},
		[]appsv1.DaemonSet{testDaemonSet("agent", 4, 4)},
	)
	if c.ID != "workloads" || c.Total != 5 || c.Healthy != 2 || c.State != models.CheckErr {
		t.Fatalf("check = %+v", c)
	}
	first := c.Problems[0]
	if first.Code != "workload.progressDeadline" || first.Severity != models.CheckErr || first.Name != "broken" || first.Count != 0 || first.Want != 1 {
		t.Fatalf("problems[0] = %+v", first)
	}
	var frontend, db *models.ClusterProblem
	for i := range c.Problems {
		switch c.Problems[i].Name {
		case "frontend":
			frontend = &c.Problems[i]
		case "db":
			db = &c.Problems[i]
		}
	}
	if frontend == nil || frontend.Code != "workload.unavailable" || frontend.Severity != models.CheckWarn ||
		frontend.Kind != "Deployment" || frontend.Namespace != "web" || frontend.Count != 2 || frontend.Want != 3 {
		t.Fatalf("frontend = %+v", frontend)
	}
	if db == nil || db.Kind != "StatefulSet" || db.Count != 1 || db.Want != 2 {
		t.Fatalf("db = %+v", db)
	}
}

func TestClassifyWorkloadsDefaultsReplicasToOne(t *testing.T) {
	d := testDeployment("single", 0, 0)
	d.Spec.Replicas = nil
	c := classifyWorkloads([]appsv1.Deployment{d}, nil, nil)
	if c.Total != 1 || len(c.Problems) != 1 || c.Problems[0].Want != 1 {
		t.Fatalf("nil replicas means 1: %+v", c)
	}
}

func TestClassifyWorkloadsIgnoresScaledToZero(t *testing.T) {
	c := classifyWorkloads(
		[]appsv1.Deployment{testDeployment("idle", 0, 0)},
		[]appsv1.StatefulSet{testStatefulSet("idle-db", 0, 0)},
		[]appsv1.DaemonSet{testDaemonSet("nowhere", 0, 0)},
	)
	if c.Total != 0 || c.State != models.CheckOK || len(c.Problems) != 0 {
		t.Fatalf("scaled to zero = %+v", c)
	}
}

var healthNow = time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)

func testPod(name string, phase corev1.PodPhase, cs ...corev1.ContainerStatus) corev1.Pod {
	p := corev1.Pod{ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: "web"}}
	p.Status.Phase = phase
	p.Status.ContainerStatuses = cs
	return p
}

func runningContainer(name string, ready bool, startedAgo time.Duration) corev1.ContainerStatus {
	return corev1.ContainerStatus{Name: name, Ready: ready, State: corev1.ContainerState{
		Running: &corev1.ContainerStateRunning{StartedAt: metav1.NewTime(healthNow.Add(-startedAgo))},
	}}
}

func TestClassifyPodsUsesGraphSeverity(t *testing.T) {
	crash := testPod("crash", corev1.PodRunning, corev1.ContainerStatus{Name: "app", State: corev1.ContainerState{
		Waiting: &corev1.ContainerStateWaiting{Reason: "CrashLoopBackOff", Message: "back-off 5m0s"},
	}})
	c := classifyPods([]corev1.Pod{
		testPod("fine", corev1.PodRunning, runningContainer("app", true, time.Hour)),
		testPod("slow", corev1.PodRunning, runningContainer("app", false, 5*time.Minute)),
		crash,
		testPod("done", corev1.PodSucceeded),
	}, healthNow)

	if c.ID != "pods" || c.Total != 3 || c.Healthy != 1 || c.State != models.CheckErr {
		t.Fatalf("check = %+v", c)
	}
	first := c.Problems[0]
	if first.Code != "pod.waiting" || first.Severity != models.CheckErr || first.Container != "app" ||
		first.Reason != "CrashLoopBackOff" || first.Kind != "Pod" || first.Name != "crash" || first.Namespace != "web" {
		t.Fatalf("problems[0] = %+v", first)
	}
	if second := c.Problems[1]; second.Code != "pod.notReady" || second.Severity != models.CheckWarn || second.Name != "slow" {
		t.Fatalf("problems[1] = %+v", second)
	}
}

func TestClassifyPodsLeavesFailedJobPodsToJobs(t *testing.T) {
	p := testPod("nightly-1-abcde", corev1.PodFailed, corev1.ContainerStatus{Name: "job", State: corev1.ContainerState{
		Terminated: &corev1.ContainerStateTerminated{ExitCode: 1, Reason: "Error"},
	}})
	p.OwnerReferences = []metav1.OwnerReference{{Kind: "Job", Name: "nightly-1", Controller: boolp(true)}}
	if c := classifyPods([]corev1.Pod{p}, healthNow); c.Total != 0 || len(c.Problems) != 0 {
		t.Fatalf("failed job pod = %+v", c)
	}
}

// testJob builds a Job in "batch"; cron names its owning CronJob ("" for a
// standalone Job), done is "Complete", "Failed" or "" (still running).
func testJob(name, cron, done string, finishedAgo time.Duration) batchv1.Job {
	j := batchv1.Job{ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: "batch"}}
	if cron != "" {
		j.OwnerReferences = []metav1.OwnerReference{{Kind: "CronJob", Name: cron, Controller: boolp(true)}}
	}
	if done != "" {
		j.Status.Conditions = []batchv1.JobCondition{{
			Type: batchv1.JobConditionType(done), Status: corev1.ConditionTrue,
			Reason: "BackoffLimitExceeded", Message: "Job has reached the specified backoff limit",
			LastTransitionTime: metav1.NewTime(healthNow.Add(-finishedAgo)),
		}}
	}
	return j
}

func problemNamed(c models.ClusterCheck, name string) *models.ClusterProblem {
	for i := range c.Problems {
		if c.Problems[i].Name == name {
			return &c.Problems[i]
		}
	}
	return nil
}

func TestClassifyJobsCronJobLatestRunDecides(t *testing.T) {
	c := classifyJobs([]batchv1.Job{
		testJob("nightly-1", "nightly", "Failed", 3*time.Hour),
		testJob("nightly-2", "nightly", "Complete", time.Hour),
		testJob("weekly-1", "weekly", "Failed", 30*time.Hour),
		testJob("retry-1", "retry", "Failed", 2*time.Hour),
		testJob("retry-2", "retry", "", 0),
	}, healthNow)

	if c.ID != "jobs" || c.Total != 3 || c.Healthy != 1 || c.State != models.CheckErr {
		t.Fatalf("check = %+v", c)
	}
	if problemNamed(c, "nightly") != nil {
		t.Fatalf("a later success clears the CronJob: %+v", c.Problems)
	}
	weekly := problemNamed(c, "weekly")
	if weekly == nil || weekly.Kind != "CronJob" || weekly.Code != "job.failed" || weekly.Severity != models.CheckErr ||
		weekly.Namespace != "batch" || weekly.Reason != "BackoffLimitExceeded" || weekly.At != healthNow.Add(-30*time.Hour).Format(time.RFC3339) {
		t.Fatalf("weekly = %+v (the 24h window does not apply to CronJobs)", weekly)
	}
	if problemNamed(c, "retry") == nil {
		t.Fatalf("a running Job does not clear the last finished failure: %+v", c.Problems)
	}
}

func TestClassifyJobsStandaloneWindow(t *testing.T) {
	c := classifyJobs([]batchv1.Job{
		testJob("migrate", "", "Failed", 2*time.Hour),
		testJob("old-migrate", "", "Failed", 25*time.Hour),
	}, healthNow)
	if c.Total != 1 || len(c.Problems) != 1 {
		t.Fatalf("check = %+v", c)
	}
	if p := c.Problems[0]; p.Kind != "Job" || p.Name != "migrate" || p.Code != "job.failed" {
		t.Fatalf("problem = %+v", p)
	}
}
