package models

// ClusterHealth is the Overview start screen's checklist: is something wrong in
// this cluster, and where. It is one backend call rather than a fan of list
// calls the frontend combines, because the screen wants a single verdict and
// "what counts as a problem" must be decided in exactly one place — the same
// place the Pods list and the Resource Graph take their pod diagnosis from.
type ClusterHealth struct {
	CheckedAt string         `json:"checkedAt"` // RFC3339
	Checks    []ClusterCheck `json:"checks"`    // fixed order: nodes, workloads, pods, jobs, pvcs, events, tls, security
}

// Check states. A check is ok, warn or err by its worst problem; unknown when
// it could not run (ErrorCode says why); idle when there is nothing to judge
// yet (the security check before the first scan).
const (
	CheckOK      = "ok"
	CheckWarn    = "warn"
	CheckErr     = "err"
	CheckUnknown = "unknown"
	CheckIdle    = "idle"
)

// ClusterCheck is one row of the checklist. It is shown whether or not it found
// anything, so a healthy cluster reads as a list of passed checks rather than
// an empty screen.
type ClusterCheck struct {
	ID        string           `json:"id"`
	State     string           `json:"state"`
	Total     int              `json:"total"`     // denominator of "3/3"; group count for events
	Healthy   int              `json:"healthy"`   // numerator
	Problems  []ClusterProblem `json:"problems"`  // at most services.healthProblemCap, worst first
	More      int              `json:"more"`      // problems beyond the cap
	ErrorCode string           `json:"errorCode"` // "" | forbidden | failed
	Error     string           `json:"error"`

	// Check-specific summary fields.
	NearestDays *int   `json:"nearestDays,omitempty"` // tls: whole days until the soonest expiry
	Critical    int    `json:"critical"`              // security
	High        int    `json:"high"`                  // security
	ScannedAt   string `json:"scannedAt"`             // security: when the latest scan finished
}

// ClusterProblem is one object that needs attention. Code is a stable id the
// frontend translates, in the Resource Graph's namespace where the two
// overlap: host.<condition> (services.graphHosts), pod.<podWarnings code>,
// pvcPending, pvcLost; and workload.unavailable, workload.progressDeadline,
// job.failed, event.warning, cert.expired, cert.expiring, cert.unreadable.
// Reason and Message come from the cluster verbatim and may be empty.
type ClusterProblem struct {
	Severity  string `json:"severity"` // warn | err
	Code      string `json:"code"`
	Kind      string `json:"kind"` // the object to open: Node, Deployment, CronJob, Secret, ...
	Namespace string `json:"namespace"`
	Name      string `json:"name"`
	Container string `json:"container"` // pod problems: which container
	Reason    string `json:"reason"`
	Message   string `json:"message"`
	Count     int    `json:"count"` // events: occurrences; workloads: ready replicas
	Want      int    `json:"want"`  // workloads: desired replicas
	At        string `json:"at"`    // RFC3339 — events: last seen; jobs: finished; tls: notAfter
}
