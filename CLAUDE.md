# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

**kube-ins** is a desktop application for managing Kubernetes clusters with a visual interface. It's built using:
- **Backend**: Go with Wails v2 (desktop app framework)
- **Frontend**: React 18 + TypeScript with Vite, using PrimeReact components and Dockview for a resizable panel layout
- **Kubernetes Integration**: Uses `k8s.io/client-go` to interact with Kubernetes clusters

The app provides a unified interface to visualize and manage Kubernetes resources (pods, deployments, network policies, etc.) across multiple cluster configurations.

## Architecture

### Backend Architecture (Go)

The backend follows a layered architecture with clear separation of concerns:

```
main.go
└── controller/
    ├── app.go (Wails binding point, holds context + InstanceHub)
    └── functionBuilder.go (Exposes Go functions to frontend via Wails)
        ├── business/
        │   ├── pod.go, deployment.go, networkPolicy.go, cluster.go, terminal.go, log.go, etc.
        │   └── applyYaml.go, clusterResource.go
        ├── services/
        │   └── *Services.go (handles Kubernetes client logic and YAML operations)
        ├── repository/
        │   └── k8sClient.go (abstracts kubeconfig loading and k8s.io/client-go initialization)
        └── ipc/
            ├── hub.go (WebSocket hub for multi-instance discovery and panel transfer)
            └── messages.go (message types: MsgRegister, MsgInstanceList, MsgTransferTab)
models/
└── *Info.go (data structures for frontend serialization)
└── instanceModels.go (InstanceInfo, SerializedPanel — used by IPC system)
```

**Layer Responsibilities**:

1. **Controller** (`internal/controller/`): Entry point for Wails bindings. The `App` struct holds the `context.Context` and an `*ipc.InstanceHub`. `functionBuilder.go` exposes all callable methods to the frontend via Wails RPC, including `GetInstances()`, `GetSelfInstanceInfo()`, and `TransferTab()`.

2. **Business** (`internal/business/`): Orchestration layer that coordinates repository and service calls. Also manages app state like active cluster selection (persisted to `~/.kube-ins/.active` file).

3. **Services** (`internal/services/`): Direct Kubernetes API interactions. Takes a `kubernetes.Clientset` as a parameter (not a global). Examples: `GetPods()`, `DeletePod()`, `GetPodYaml()`, `GetClusterGraph()`.

> The backend has grown to cover most core Kubernetes resources — each has a parallel `business/<kind>.go`, `services/<kind>Services.go`, and `models/<kind>Info.go` triple (pods, deployments, daemonsets, statefulsets, jobs, cronjobs, services, endpoints, ingresses, configmaps, secrets, RBAC roles/bindings/service accounts, PVs/PVCs, storage classes, namespaces, nodes, events, quotas, limit ranges, etc.). The `securityGraph` feature (`business/securityGraph.go` → `services/securityGraphServices.go` → `models/securityGraphInfo.go`, surfaced by `components/security/SecurityRoleMap.tsx`) builds an RBAC subject→role→resource graph and needs both client and rest config (`NewK8sClientAndConfigForCluster`). The `trivy` vulnerability scanner (`business/trivy.go` + `business/trivyScan.go` → `services/trivy*.go` → `models/trivyScanInfo.go`, surfaced by `components/security/trivy/`, entry `TrivyScanner.tsx`) is different: instead of calling the k8s API it imports the **Trivy library directly** (`github.com/aquasecurity/trivy`). `services.ScanImage` hand-builds a `flag.Options` and runs `artifact.NewRunner(...).ScanImage(...)`; several non-obvious defaults are mandatory (`PackageOptions.PkgTypes`, `VulnSeveritySources: "auto"`, and the blank import `_ "modernc.org/sqlite"` for the Java/RPM DB) or scans silently return nothing. There is no `trivy k8s` misconfig scan of nodes or infrastructure.
>
>   Details that are not obvious (files that import Trivy carry `//go:build !tui`; the pure ones listed here must not import it):
>   - **Orchestration is in the backend, not the frontend.** `App.TrivyStartClusterScan` → `business.RunClusterScan` (`trivyScan.go`) lists targets once (`services.ListScanTargets`: unique images, their workloads and candidate pull secrets), scans misconfigs/secrets in parallel with each unique image, and streams `trivy:scan:progress|done|error|cancelled:{scanId}` (the id is minted by the backend; `done` carries only the id and the frontend then calls `TrivyGetScanView`). One scan per cluster at a time, tracked in the `cancelRegistry`-based `trivyScans` so the panel can reconnect with `TrivyGetRunningScan`; closing the panel does not stop it. Stop cancels the context, so queued images stop at once, but Trivy downloads manifests and layers without a context (`remote.go:121`), so the image in flight finishes its current layer. A cancelled scan is not saved.
>   - **Record vs. view.** A scan is persisted as a raw `TrivyClusterScan` record (with `schemaVersion`); everything the screen and the report show is computed from records by the pure `services/trivyView.go` (`BuildScanView`, `DiffScans`) and `trivyFixPlan.go`, together with the exceptions. Never store computed counts in a record; old records must stay readable (missing exposure shows as "unknown"). Counting is per unique `(image, CVE, pkg, pkgPath)`, so ten workloads on one image do not multiply a number. Jobs owned by a CronJob are keyed and shown by the CronJob name, which is also the name the misconfig scan uses, so diff keys line up.
>   - **History layout.** `business/trivyHistory.go` (pure): `~/.kube-ins/trivy-history/<sanitized-cluster>/<ts>-<id>.json` plus a `.meta.json` sidecar that the list reads instead of opening every record; the 20 newest per cluster are kept. Accepted risks live in `~/.kube-ins/trivy-exceptions/<cluster>.json` (vuln = CVE + image repo, misconfig = check + workload, secrets cannot be accepted; reason and expiry required, expired ones count again). Dirs `0700`, files `0600`.
>   - **The report** is rendered in Go (`business/trivyReport.go`, embedded `assets/trivy-report.html.tmpl`, `html/template` so workload names and CVE titles are escaped) and written by the controller through `saveFile`; the HTML never crosses to the frontend. Labels arrive from the frontend in its selected language.
>   - **Private registries** (`services/trivyRegistryAuth.go`, pure): pull secrets of the pod, then its ServiceAccount, are read only during a scan. Trivy sends every entry of `RegistryOptions.Credentials` to whichever registry it talks to, without comparing hosts (`pkg/remote/remote.go:181`), so exactly **one** credential, the one whose host matches the image's registry (Docker Hub aliases included), is passed, and never logged, persisted or sent to the frontend; only the secret's `ns/name` is recorded. `RegistryOpts()` also carries those credentials into `DownloadDB`/the Java DB download, which would leak them to the DB registries, so a credentialed scan first refreshes the DBs **without** credentials and then runs with DB updates disabled. With no match Trivy falls back to the local `~/.docker/config.json`.
>   - **Timeouts.** `opts.Timeout` is applied only inside `artifact.Run`, not on the `NewRunner` path used here, so each image is wrapped in `context.WithTimeout` (12 min) explicitly. The Trivy version comes from `debug.ReadBuildInfo` (library use reports `dev`), and the DB `UpdatedAt` from `metadata.NewClient(db.Dir(cacheDir))` after the image scans.
>   - **Frontend.** Four sections (Summary, Fix plan, Findings, Coverage) over one `useScanView`; selected section/scan live in `stores/trivyStore.ts` (not persisted), the AI-suggestions switch is the one persisted field (default off; "Ask AI" only pre-fills the scanned cluster's assistant tab through `components/ai/useAskAi`, never sends).
>
> Importing Trivy also has a **binary-wide side effect on logging**: its `pkg/log` `init()` calls `slog.SetDefault` with a handler that only buffers records into a slice until Trivy initialises its own logger, and since Go 1.21 `slog.SetDefault` reroutes the standard `log` package through the default handler too. Every `log.Print*` in the process therefore went nowhere — and kept working in tests, which never link Trivy. `main.go` restores `log.SetOutput(os.Stderr)` + `log.SetFlags` right after the `--tui` branch (stderr, never stdout — see the sidecar protocol below; and not for the TUI, which owns the screen). Anything built on `slog.Default()` inherits the same trap. Follow the existing triples when adding a resource — see "Adding a New Resource Type" below.

> Six features go beyond the per-resource triples:
> - **CRDs & generic object CRUD** (`business/crd.go` + `business/objectYaml.go` → `services/crdServices.go`/`objectYamlServices.go` → `models/crdInfo.go`, surfaced by `components/crd/main.tsx` + the `objectYaml` Dockview panel, and by TUI `crd.go`/`describe.go`). Unlike the typed triples, this path is **GVR-addressed via the dynamic client** and so needs the rest config (`NewK8sClientAndConfigForCluster`), not just the clientset. `GetCRDs(clusterName)` lists CustomResourceDefinitions; the CRD list **row-expands** to that CRD's live instances via `GetCustomResources(clusterName, group, resource)`. Any object (CRD or custom-resource instance) is then viewed/edited/deleted/described generically by (group, resource, namespace, name) through `GetObjectYaml`/`UpdateObjectYaml`/`DeleteObject`/`GetObjectDescribe` — the same generic helpers the Security Role Map detail modal and TUI describe panel reuse.
> - **Live resource Monitoring** (`business/metrics.go` → `services/metricsServices.go` → `models/metricsInfo.go`, surfaced by `components/monitoring/main.tsx`). `GetMetricsSnapshot(clusterName)` returns one point-in-time `MetricsSnapshot` (cluster totals, nodes, pods, workloads) from metrics-server; pods carry per-container usage and a resolved top-level owner (ReplicaSet→Deployment) so the dashboard can drill down. metrics-server is point-in-time only, so trend charts are built **client-side**: the dashboard polls every ~4s and keeps a rolling time-series in `stores/metricsStore.ts` (in-memory, **not** persisted — contrast with `eventsStore`). Trend charts use `lib/LiveChart.tsx` (chart.js loaded lazily; the one place chart.js defaults — font, base colours — are set) with a linear time x-axis. A point-in-time reading (cluster/node CPU and memory on Overview, Monitoring and Nodes) is `components/shared/Gauge.tsx` instead — plain CSS, no canvas, drawn as **capacity cells**: `lib/usage.tsx::cpuCells`/`memCells` split the capacity into one cell per core or GiB step (≤20 cells, ≤10 in a compact node row), the fill runs through them in the reading's tone, and empty cells past the 60%/80% thresholds are tinted faintly in the warn/err tones, so the zones show without ticks, flags or a needle. Every other bar is a flat 4px rail whose empty part is a light step of its fill (`CssBar`, the global `.p-progressbar` override, the AI model pull); and a cluster without metrics-server shows `shared/NoMetrics.tsx`, not a warning.
> - **Overview health checklist** (`business/clusterHealth.go` → `services/clusterHealthServices.go` (pure classifiers) + `services/clusterHealthRunner.go` → `models/clusterHealthInfo.go`, surfaced by `components/overview/ClusterChecklist.tsx` inside `overview/main.tsx`). The start screen answers "is something wrong, and where": `App.GetClusterHealth(cluster, force)` is **one call** returning checks in a fixed order (`nodes, workloads, pods, jobs, pvcs, events, tls, security`), each shown whether or not it found anything; a failing one opens into at most 10 problems (`More` counts the rest). The classifiers reuse the Resource Graph's own diagnosis — `graphHosts`, `podWarnings`/`podWarningLevel`, `eventTime`, the `pvcPending`/`pvcLost` codes — so the Overview, the Pods list and the graph never describe one object differently, and the frontend reuses their wording (`resources:pod.warning.*`, `panels:resourceGraph.issue.*`). The models are `ClusterCheck`/`ClusterProblem`, because `HealthCheck` is the Diagnostics preflight's. Rules that are load-bearing:
>   - **Errors are per check.** A Forbidden list makes its row `unknown/forbidden` ("No permission") and nothing else; any of the three workload lists failing fails the whole `workloads` check, so a partial count never reads as healthy. The screen-wide error appears only when all six resource checks failed with a non-permission error (`allUnreachable`). `GetClusterCounts` likewise returns `-1` for a Forbidden tile (shown as "—") instead of failing the row.
>   - **Caches, bypassed by `force` ("Check now").** The TLS check (every `kubernetes.io/tls` Secret, field-selected server-side) is cached 10 min per cluster, never when it could not run; the security check is cached by `(newest scan id, exceptions file mtime/size)` and only until the earliest accepted risk expires (the view stops applying it then, with no file changing), so accepting a risk shows at once and an expired one counts again. Every list uses `ResourceVersion: "0"` (watch cache), and the panel polls every 30s and skips a tick while one is in flight.
>   - **Noise rules.** Job pods that failed are left to the jobs check; a CronJob is judged by its latest finished Job alone, whatever its age (a later success clears it), standalone Jobs for 24h; Warning events count for 1h, grouped by reason, and never raise a check above warn; certificates warn at 30 days, or at a third of their lifetime when that is shorter (cert-manager renews at two thirds, so a short-lived rotated certificate is only late past that point). A row with no problems opens its list instead of expanding. Security counts are the Trivy Summary headline's (critical/high over vulns + misconfigs + secrets, exceptions applied via `GetTrivyScanView`), and a scan older than 7 days is a warning.
>   - **Secret data never leaves Go** — a TLS problem carries ns/name, `notAfter` and the first DNS name. `business/clusterHealth.go` has no build tag and imports no Trivy (it reads the pure history files), so the TUI build keeps compiling.
> - **In-app updater** (`business/update.go` + `business/selfUpdate.go` → `services/selfUpdateServices.go` + `services/selfUpdate_{linux,windows,darwin}.go`, surfaced by `components/titlebar/UpdateModal.tsx`): `App.CheckForUpdate` fetches `https://kubeinspector.com/version.json` (overridable via `KUBE_INS_UPDATE_MANIFEST` for local testing) and compares with `appVersion` via `golang.org/x/mod/semver`. The manifest carries an `assets` map keyed by platform (`linux-deb`, `linux-rpm`, `windows-amd64`, `darwin-arm64`); `resolveAsset` picks this machine's entry and sets `Installable`, and the title-bar pill opens a two-step modal (download with a percentage bar, install with an indeterminate one) that ends by restarting the app. `App.StartSelfUpdate(sessionId)` runs it, streaming `update:progress:${id}` / `update:done:${id}` / `update:error:${id}`; `CancelSelfUpdate` aborts the download only — cancellation is dropped before the installer runs (`context.WithoutCancel`) so dpkg/rpm is never killed mid-transaction. Every download is checked against the `<assetUrl>.sha256` sidecar CI publishes beside each artifact, because on Linux the file is then handed to the package manager as root.
>
>   Each platform installs differently and that difference is load-bearing. **Linux** cannot update in place — the tree is root-owned under `/opt/kube-inspector`, dpkg/rpm-managed, and `chrome-sandbox` must stay setuid root — so the package goes to `pkexec apt-get install` / `pkexec dnf install` **synchronously** (falling back to `dpkg -i` / `rpm -Uvh` where those are missing — `services/selfUpdate_linux.go::installCommand`), and only then does the shell relaunch. The resolving front ends come first because the package declares Depends: `dpkg -i` unpacks *before* failing on a missing one and leaves the package unconfigured, so postinst never restores `chrome-sandbox`'s setuid bit and the app stops starting. **Windows** runs the NSIS installer with `/S` and does *not* wait: the installer closes the running app itself and restarts it (`nsis.runAfterFinish`). **macOS** stages the new bundle out of the dmg and hands the swap to a detached helper script that waits for the app to exit first, since macOS maps the running executable out of the bundle being replaced. Hence `RunInstaller`'s two restart modes: `RestartRelaunch` (we re-exec) vs `RestartExternal` (we only quit), which the frontend turns into `relaunchApp()` or `quitApp()` — new `shell:relaunch` / `shell:quitApp` IPC channels, so **the updater only completes under the Electron shell**; elsewhere `Installable` is false and the modal falls back to opening the downloads page. The manifest and the `.sha256` sidecars are generated by the Makefile `docs-downloads` target and the `Checksums` step in each `build.yml` build job. The dialog also shows **what changed**: `App.GetChangelog(from, to)` (`business/changelog.go`) fetches `https://kubeinspector.com/changelog.json` (overridable via `KUBE_INS_CHANGELOG_URL`) and keeps every release in `(from, to]` — skipped releases included — minus the `Internal` section; `titlebar/ChangelogNotes.tsx` renders it with `lib/inlineMarkdown.tsx`, a deliberately HTML-free renderer for the bold/italic/code/link subset, since the text comes off the network. It is fetched separately from `CheckForUpdate`, only while the dialog is open, and any failure (offline, or a site deployed before the file existed) falls back to a link to the changelog page.
> - **AI assistant** (`internal/ai/` + `business/ai.go`, surfaced by `components/ai/AiAssistantPanel.tsx`, a Dockview tab per cluster): a local-LLM chat agent backed by **Ollama** (`github.com/ollama/ollama/api`), default host `http://localhost:11434`. Not a per-resource triple — see the dedicated section below.
> - **Toolbox** (`business/toolbox.go` → `services/toolboxServices.go` → `models/toolboxInfo.go`, surfaced by the ClusterBar's tools button → `components/toolbox/ToolboxPanel.tsx`, panel id `toolbox:${cluster}`). It lists in-cluster tools one per row; one is built:
>   - **Cluster history inspection** (`components/toolbox/history/`, panel id `cluster-history:${cluster}`). It reads the change history that the separate `toolbox/` controller records into ClickHouse.
>   - **Cluster migration** (`components/toolbox/migration/`, panel id `migration:${source}`). The first feature that touches two clusters at once. See below.
>
>   The Toolbox tab is one row per tool (`ToolboxPanel.tsx::TOOL_ROWS`), each saying what *its* tool needs. Chart-side, `tools.history.enabled` gates every template through the `toolbox.history.enabled` helper, written to work with no `tools` key because `helm upgrade --reuse-values` does not merge new defaults. Services carry `kubeinspector.com/tool`; `discoverToolbox` skips another tool's Service and treats an unlabelled one as History, and `/api/v1/info` reports `tool` and `capabilities`.
>
>   How Cluster Migration works (`business/migration.go` → `services/migration{Objects,Preflight,Mover,Cutover}.go` → `models/migrationInfo.go`, worker image `toolbox/mover`, e2e `make -C toolbox e2e-migration`):
>   - **No install, and the desktop is the conductor.** It alone holds both kubeconfigs, so the other cluster's credentials are never written to a cluster. It starts short-lived workers per volume (`kube-ins/mover=true`): a receiver Pod + NodePort Service on the target, a one-pass sender Job on the source. Transport is rsync over SSH with per-migration keys in a namespace Secret; the authorized key is forced to `mover.sh rsync-only`.
>   - **A sender runs one pass and ends.** A looping one would keep a ReadWriteOnce volume on its node and stop a rescheduled application pod attaching it. RWO senders are pinned to the application pod's node and mount read-only; addresses are tried pod IP first, then NodePort.
>   - **Phases** (`preparing → copying → ready → cutover → done`, or `failed`/`cancelled`): prepare applies everything held back (replicas 0, CronJobs suspended, DaemonSets not yet) after a dry run, so rejections cost no downtime. The final switch (`RunMigrationCutover`, steps `stop → drain → finalSync → cleanup → apply`) is resumable from `rec.Step`, and **the last copy never starts while a pod still mounts a copied volume**.
>   - **`kube-ins/migration=<id>` marks objects a migration in progress made**, so a retry does not see them as conflicts. The final server-side apply omits it, which removes it; left behind, a later migration would take a production disk for a half-finished one of its own. An existing PVC can only ever be skipped (`MigrationDecisions`).
>   - **One process drives one migration** (`driveMigration` owns the record; requests only set flags), guarded across app instances by a heartbeat lock file `~/.kube-ins/migrations/.lock-<id>`. Records live beside it as `<source>/<ts>-<id>.json`, facts only, no Secret values.
>   - The worker image is pinned by `services.DefaultMigrationMoverImage` and published by `toolbox.yml`; it must exist before an app release refers to it.
>
>   How history inspection works:
>   - **Reaching toolbox.** It goes through the **API server's service proxy**, using the cluster's own kubeconfig, so there is no port-forward. The Service is found by the chart labels `app.kubernetes.io/name=toolbox,component=collector`; when a cluster-wide list is Forbidden it falls back to the `toolbox` namespace. The API token is the `api-token` key of the Secret with the same name.
>   - **The token header.** The token is sent as `X-Toolbox-Token`, because the proxy consumes `Authorization` itself.
>   - **Caching.** The endpoint is cached per cluster for 60s. A 401, 404 or 503 triggers one rediscovery, since the release may have been reinstalled.
>   - **Status.** `GetToolboxStatus` never errors; its `state` (`ok`, `notInstalled`, `forbidden`, `unreachable`) is the answer the row shows.
>   - **List filters.** Every filter is server-side and goes straight through `changeParams` to toolbox (`kind`, `name`, `path` as a JSON-pointer prefix, `attribution`, `since`/`until`); `ListToolboxAttempts` blanks the ones the attempts endpoint does not have. The filters and the selected view live in `stores/historyStore.ts`, keyed `history:${cluster}` and **not persisted** — a filter surviving a restart would look like missing history. A custom range goes to PrimeReact `Calendar`, which must get `null` rather than `[null, null]` when empty: its time picker reads the first date unguarded and crashes the panel. Cells offer a hover "filter by this" key (`Pivot`), and the Via column is `history/Attribution.tsx` (a shape mark, not colour). Source IPs are shown only in the change detail, not in the lists.
>   - **Object history.** A per-object timeline panel (`history/ObjectHistoryPanel.tsx`, Dockview type `objectHistory`, id `object-history:${cluster}:${resource}[.${group}]:${ns}/${name}`) is opened from the list row ⋮ menu, the YAML/objectYaml and Describe toolbars and the pod detail (`history/HistoryButton.tsx`). It reads the ordinary changes endpoint filtered by resource/namespace/name, plus `group` where the caller knows it (`ToolboxChangeFilter.Group`: `""` = any, `"core"` = the core group — never send `""` as a group, toolbox would read it as core). Any two points, or a point and the live object, are compared in their **restorable** form, and lifecycles that share a name stay in one timeline with a divider where the UID changes. Whether toolbox answers is `stores/toolboxStatusStore.ts`: one cached check per cluster (60s, deduplicated) shared by every entry point, which is held off with the reason on hover when the state is not `ok`.
>   - **Dry run before a rollback.** `history/RollbackDialog.tsx` is the one confirmation for both panels: opening it calls `DryRunToolboxRollback` (the same write with `dryRun=All`) and the confirm button stays off until that passes. A re-create into a namespace that is gone is named as such, because the API server's own answer is a bare NotFound. After a rollback `useRollbackFollowUp` refreshes every 5s (giving up after 120s: toolbox writes a change it could not attribute only after its 90s retry) until the rollback's own change — field manager `kube-inspector` — appears, and marks it.
>   - **Recording health and gaps.** The toolbox leader writes a heartbeat row (`recorder_heartbeats`, every 15s) tagged with its **term** (a UUID per run of the watchers). A *gap* — changes made then were never seen — is any change of term however short (a new leader lists afresh and records nothing from before it starts), or a silence within one term longer than `recorder.gapThreshold` (45s). Heartbeat times are bound as Unix ms (`fromUnixTimestamp64Milli`): clickhouse-go binds a `time.Time` parameter at second precision. toolbox serves them as `/api/v1/gaps` and a one-call `/api/v1/health` (last hint per source, leader lease, newest heartbeat, 7-day coverage, 24h attribution mix, what the release records). On the desktop `GetToolboxHealth` / `GetToolboxGaps` treat toolbox's own **404 as "older release"** (`Supported: false` / no gaps), never as an error, so a new desktop keeps working against an old toolbox; `ToolboxError.Code` carries the status for that. Gaps appear as bands in the changes list (`history/gaps.tsx::withGaps` — a gap older than the oldest loaded change is held back while more pages remain), as dividers in the object timeline, and as coverage in `toolbox/RecordingHealth.tsx`, which opens by itself when something needs attention. `toolbox/InstallGuide.tsx` replaces the history row's hint when toolbox is not installed; its chart reference must match what `.github/workflows/toolbox.yml` publishes (`oci://ghcr.io/opensourcemonkeys/charts/kube-inspector-toolbox`, tag `toolbox-v<semver>`).
>   - **toolbox writes each change once, and the overview reads a rollup.** The correlator holds a change it cannot attribute until its retry (`enrich.retryAfter`, 90s) instead of writing it unattributed and re-writing it, so new rows never get a second version. That is what lets the `changes_hourly` `SummingMergeTree` (filled by a materialized view, `version = 1` only) count each change once; `/api/v1/stats` reads whole hours from it and the partial edge hours from `changes` **without `FINAL`** (same `version = 1` rule), and falls back to the old `FINAL` queries for windows under a day, columns under an hour, or windows reaching back before `rollup_state.since` (no back-fill). `rollup_test.go` holds the hybrid result equal to the raw one. Measured on 50M rows (`make bench-store`): overview 4.9s/7.5s (7/90 days) → 0.4s; lists unchanged at 1.2–2.5s. Do not re-introduce projections or parallel `FINAL` queries for this: projections are not used under `FINAL`, and parallel `FINAL` scans measured slower (each already takes every core).
>   - **Overview.** The history panel opens on `history/HistoryOverview.tsx` (view `overview`, the default in `historyStore`): four tiles from `/stats` `totals`/`previous` (absent from an older toolbox — the tiles are then replaced by a note), a stacked activity chart per verb, a table view of the same, and three top lists. The column width is `history/buckets.ts`: preset ranges have their own width, a custom range is fitted to ~48 columns, and columns start on multiples of the width since the epoch, the way ClickHouse's `toStartOfInterval` aligns them. The verb colours are `--cat-6/2/4/1` **in that order** — the only order of the app's categorical tokens that passes the dataviz validator's CVD and normal-vision checks for adjacent stack segments; the tokens themselves sit below its chroma floor on purpose, so verbs are also named by the legend, tooltip and table. Recording gaps are hatched behind the bars by an inline chart.js plugin (`LiveChart` takes `plugins`). A drill (a column, a table row, a top-list row) **clears the list-only filters** the overview does not show, so the Changes view matches the number clicked.
>   - **Rejected requests, users, export.** Attempts page by a `(ts, audit_id)` cursor (the audit ID is the API server's string, not a UUID) and open in `history/AttemptDetail.tsx` beside the list. Users carry per-verb counts; all four at zero with `changes > 0` means an older toolbox and shows "—". Export (`App.ExportToolboxHistory`) asks for the file **first**, then pages through toolbox 1000 rows at a time up to `services.ToolboxExportLimit` (50,000) in `services/toolboxExportServices.go` — every row the filter matches, not just the loaded pages. JSON passes toolbox's own records through (patch included, stored objects never requested); CSV is flat, and every cell starting `= + - @` (or tab/CR) gets an apostrophe, because object names, user agents and refusal messages are written by whoever made the request.
>   - **Live stream.** On the first page of Changes with a range running to now, `history/useChangeStream.ts` follows toolbox's `/api/v1/changes/stream` (SSE through the service proxy, on the **streaming** client — the ordinary 20s timeout would cut it) and `mergeChange` places each change by its time, because a change written after its retry is older than ones that arrived before it. Polling is off while live; the stream ending for any reason (an older toolbox answers 404) turns it back on until the filter changes. The stream resends its whole lookback on connect, so the client must de-duplicate by `eventId`. toolbox has no web UI of its own any more (`internal/web` was removed); Kube Inspector is its UI.
>   - **TUI.** `internal/tui/history.go` is the Cluster History view: a server-side filter (`F`, `namespace= user= verb= since=` with a `d` suffix allowed), paging (`M`) and undo (`U`: dry run first, then a confirmation naming the object, the change and the dry-run result). It uses the list screen's `rowAction.custom` (runs with or without a selected row and does its own confirming) and `resourceDef.noDescribe`/`hints`. Its title is only rewritten on the UI thread — the refresh goroutine calls `list` too.
>   - **Docs.** The user-facing pages are the `Toolbox` section of the site (`docs/toolbox/`: overview, Cluster History install, Cluster History, object history & rollback, recording health, Cluster Migration), with screenshots from `docs_shots.py` scenes `toolbox-health`, `history-overview`, `history-changes`, `object-history`. `InstallGuide.tsx` links to `https://kubeinspector.com/toolbox/history-install/`; keep its Helm command and the install page's in step with `toolbox.yml`.
>   - **Comparisons.** "The change" diffs `before` against `after` exactly as stored. "Against live" compares the *restorable* form with the live object. `restorable` is `cleanUnstructured` plus the deletion markers, applied to both sides, so that diff is exactly what a rollback writes.
>   - **Secrets.** A live Secret is redacted with the same `sha256:` hash toolbox uses (`redactSecret` must match `toolbox/internal/diff.redact`).
>   - **Rollback semantics.** `RollbackToolboxChange` **re-reads the version from toolbox** and never takes YAML from the frontend. It replaces the object with a PUT carrying the live `resourceVersion`, so fields added since are removed and a concurrent write fails instead of being overwritten. A missing object is created instead. Core Secrets are refused, because toolbox never stores their values.
>   - **The diff editor.** It is the first Monaco `DiffEditor` in the app. It depends on `monacoBootstrap.ts` *refusing* a worker: Monaco then runs its editor worker on the main thread, whereas the old no-op stub made every worker request, the diff included, wait forever. `ChangeDiff.tsx` also keeps and disposes the diff models itself, because `@monaco-editor/react` disposes them before the editor, which Monaco 0.5x rejects.

4. **Repository** (`internal/repository/`): Abstracts kubeconfig loading. Provides six constructors in two families:
   - `NewK8sClient()` / `NewK8sClientAndConfig()` / `NewMetricsClient()` — read the global active kubeconfig path (set via `SetActiveKubeconfig()`). Still used by cluster-management functions that don't have a per-tab cluster.
   - `NewK8sClientForCluster(clusterName)` / `NewK8sClientAndConfigForCluster(clusterName)` / `NewMetricsClientForCluster(clusterName)` — load `~/.kube-ins/{clusterName}.yaml` directly, **bypassing the global active path**. Used by all resource-fetching business functions so each panel stays pinned to its cluster regardless of which cluster the user has globally selected. Falls back to `NewK8sClient()` when `clusterName == ""`.

5. **Models** (`internal/models/`): Struct definitions for frontend serialization (e.g., `PodInfo`, `DeploymentInfo`). These are marshaled to JSON by Wails.

6. **IPC** (`internal/ipc/`): Multi-instance discovery and panel transfer over WebSocket. The first kube-ins process binds `localhost:34200` and becomes the hub server; subsequent processes connect as clients. The hub auto-reassigns when the server exits. Exposes `GetInstances()`, `GetSelfInfo()`, `TransferTab()` on `InstanceHub`.

   The handshake is authenticated, because the port is **fixed** and a `SerializedPanel` is arbitrary enough to be an injection vector (`yamlEditor`/`objectYaml`/`applyYaml` aimed at anything). Two independent gates: `CheckOrigin` accepts **only an empty `Origin`** — browsers always stamp one and no legitimate hub client is a browser — and every handshake must present the shared token from `~/.kube-ins/.hubtoken` as `?token=` (compared with `crypto/subtle`), which also keeps out another local account. Unlike `rpcserver.go`'s per-process token, the hub's is **cross-process**, so it lives in a `0600` file created by whichever process starts first: `hubtoken.go::ensureHubToken` is create-or-read (`O_EXCL`, re-read on `EEXIST`) rather than "the server writes it", because the process that wins `net.Listen` is not necessarily the one that gets there first. **There is no unauthenticated fallback** — if the token cannot be established the hub simply never starts and `GetInstances()` reports this process alone. Consequence: instances older than v0.16 and newer ones cannot see each other.

   Register payloads are validated (`uuid.Parse`, not this hub's own ID, not already registered) **before** they reach the client map, and the handler's cleanup deletes by pointer identity. Both matter for the same reason: a client stored in the map before validation, or evicted by a later registration, stays listed forever with nothing draining its 64-slot `sendCh`, so every `send()` silently hits the `default:` branch.

7. **AI** (`internal/ai/`): The Ollama-backed assistant agent loop, kept separate from the per-resource layers. `agent.go` runs the chat↔tool loop (`RunChat`); `registry.go`/`models.go` handle model discovery, capability detection, and pulls; `client.go` wraps the Ollama API client; `tools.go` defines the `Tool` type. The **tool registry** (the list of cluster actions the model may call) lives in `business/ai.go::aiTools()` — each tool's `Run` closure delegates to the same `business.GetPods`/`DeletePod`/`ApplyYaml`/etc. functions the UI uses, so each assistant tab is pinned to its cluster the same way panels are. See "AI Assistant" below.

8. **TUI** (`internal/tui/`): A `tview`/`tcell` terminal UI that is an alternative front end to the **same `internal/business` functions** — it imports no Wails and adds no service endpoints. `Run(ctx, version)` (`run.go`) drives a `tview.Pages` stack (cluster screen → split workspace → yaml/logs/exec overlays). Most screens show one at a time, but the **workspace** (`menu.go::showWorkspace`) is split k9s-style: the resource menu (TreeView) on the left beside the generic list (`resourcelist.go::buildResource`) on the right — pods open by default, and the **left/right arrows move focus between the two panes** (`loadResource` swaps the right-pane body). `registry.go` is the data-driven core: each resource `view` maps via a `resourceDef` to its `business.GetX`/`GetXYaml`/`UpdateXYaml`/`DeleteX` functions (+ extra `rowAction`s like node cordon/drain) — add a resource by appending one entry. Logs use `business.StartLogStream` with a `QueueUpdateDraw` callback; exec uses `app.Suspend()` to hand the raw tty to `business.CreatePodExecSession` (tview has no embedded terminal emulator), disconnect with **Ctrl-]**. Keybindings (`keys.go`) are cross-platform-safe single letters (k9s-style), shown top-right by the status bar. See "TUI / CLI Mode" below.

9. **Shell transport** (`internal/controller/transport.go`, `transport_wails.go`, `rpcserver.go`): The controller is **shell-agnostic**. Everything Wails-specific (pushing events, native save dialogs) sits behind the `Transport` interface, so `functionBuilder.go` and `app.go` contain **no Wails imports** — `transport_wails.go` is the only file in the package that imports Wails. Business logic emits through `a.emit(event, data...)` and prompts through `a.saveFile(opts)` rather than calling `runtime.*` directly.

   `rpcserver.go` is the second implementation: a loopback HTTP+WebSocket server that exposes the same App over `POST /rpc/{method}` (a **reflection dispatcher** — no per-method routes) and `GET /events`. It deliberately mirrors Wails' promise semantics so the generated bindings work unchanged: a trailing Go `error` return rejects, whatever remains resolves. `main.go --serve` runs it headless, which lets the whole app be exercised in a plain Chromium tab. Security: ephemeral loopback port (never fixed — 34200 belongs to the IPC hub), a per-process token injected into `index.html` (not the URL, so cross-origin pages cannot read it), and an Origin check on both `/rpc` and the WS handshake.

   `shellchannel.go` is the third piece: a `GET /shell` WebSocket that a native shell's **main process** attaches to, so Go can ask it for a native save dialog (the exports that write a file — `SaveText`, `SaveSvg`, the vulnerability report's `TrivyExportReport`/`TrivyExportImageReport` via `saveTrivyReport` — decide to prompt on the Go side, through `a.saveFile`). `Server.SaveFile` therefore has three branches — in-process `NativeDialog`, the attached shell channel, then a `~/Downloads` fallback for plain-browser mode. It goes to the main process rather than the renderer because the renderer may be reloading or crashed at exactly that moment, and because it means **no new exported `App` method** is needed (see the binding constraint below). Requests time out after 2 minutes and drop immediately if the shell disconnects.

   Two constraints worth knowing before editing this area:
   - **Wails binds every exported method of `App`** into the generated TypeScript. That is why `Bootstrap` is a package-level function and `start` is unexported — an exported method taking a `Transport` interface breaks binding generation.
   - The dispatcher wraps calls in a `recover`. Several business functions log a client-construction error and then dereference the nil client (e.g. `business/pod.go::GetPods`); without the recover such a panic aborts the connection and leaves the frontend on a promise that never settles.

10. **Electron shell** (`electron/`): A second shell that embeds Chromium instead of using the system webview, so Linux packages carry **no `libwebkit2gtk` dependency**. Wails is untouched and remains a first-class target — this is an additional shell, not a replacement. (Energy/CEF was evaluated and rejected: it compiles fine but swaps `libwebkit2gtk` for a `liblcl.so` + CEF runtime dependency, and its own window loop would have had to displace Wails.)

    `main.cjs` spawns the Go binary as a **sidecar** (`--serve --shell-channel`) and parses the URL and shell token from its stdout. It does **not** load that URL directly: the window loads a fixed `app://kube-inspector` origin, and a `protocol.handle` forwards those requests to the sidecar. This is not cosmetic — the sidecar binds an ephemeral port (a fixed one would clash between instances), and browser storage is keyed by **origin**, so loading `http://127.0.0.1:<random>` made every launch look like a brand new site and silently wiped all persisted UI state (theme, events, AI chat). Two consequences: the proxy forwards only `content-type`/`x-kube-ins-token` and buffers the response — passing the renderer's own headers through made Chromium reject the proxied module scripts with `net::ERR_UNEXPECTED` — and the event WebSocket cannot travel through a custom protocol, so `preload.cjs` hands the renderer the sidecar's real address via `__KUBE_INS_SHELL__.rpcUrl` and `originAllowed` in `rpcserver.go` accepts the `app://` origin for that one cross-origin connection. The Go binary *is* the application; this shell only supplies a window and the few things a page cannot do — adding a backend feature never touches `electron/`. `preload.cjs` fills in `window.__KUBE_INS_SHELL__`, the hook `wailsBridge.ts` already reads, so `TitleBar.tsx` works unmodified with `contextIsolation`/`sandbox` on.

    Lifecycle details that matter: `app.requestSingleInstanceLock()` is **deliberately not used** (multi-instance tab transfer via `internal/ipc` is a feature); shutdown goes `stdin.end()` → `SIGTERM` → `SIGKILL` after 3s; and `serve()` in `main.go` watches for **stdin EOF** so the sidecar cannot outlive an Electron process that was `SIGKILL`ed. That watchdog is skipped when stdin is a character device, so `kube-ins --serve` from a terminal or under systemd is unaffected.

    **A crashed renderer is recoverable.** The backend survives a renderer crash, so `render-process-gone` on an app window (not the drag ghost, not a `clean-exit`, not while quitting) shows a native dialog — Reload / Reload and open Diagnostics / Close window — from `electron/crashRecovery.cjs` (pure, `npm test` in `electron/`, run by CI and `make check`). "Open Diagnostics" cannot be an IPC message, since the page that would receive it is the one that died: the window reloads with `?after-crash=diagnostics`, which `frontend/src/lib/afterCrash.ts` reads once and strips, and `DockviewContainer` opens Diagnostics after the start screen. A new module `main.cjs` requires must also be listed in `electron-builder.yml` `files`, or the packaged app dies on a missing require that no dev run shows.

    **Dev mode** is `make dev` — one command. `electron/dev.cjs` starts the Go backend (`go run -tags kubeinsdev`), Vite and Electron, waits for each to print its address, and tears all three down together on Ctrl-C (POSIX: `detached` + `kill(-pid)`, because `go run` execs the real binary as a child and signalling only `go run` leaves the port held). `make electron-dev-go` / `-vite` / `electron-dev` still exist for debugging one piece alone, and `make dev-wails` runs the old Wails/webview loop. `make bindings` generates the gitignored `frontend/wailsjs` when missing — `wails dev` used to do that implicitly.

    Three relaxations are gated behind the `kubeinsdev` build tag (`dev_on.go` / `dev_off.go`), which appears in no `build-*`/`pkg-*` target: the port is pinned (`KUBE_INS_DEV_PORT`, default 34567) so `vite.config.ts` can proxy to it; the token check is skipped, because Vite serves `index.html` itself and cannot receive the injected token; and `devOriginAllowed` accepts loopback http origins. That third one is **not optional** — the page is served by Vite, so requests carry `Origin: http://localhost:5173`, and the proxy's `changeOrigin` does not help because it rewrites *Host*, not *Origin*. Without it every RPC call and the `/events` socket from a Vite-served page 403s. The loopback bind still applies in dev, so nothing off the machine can reach the server whatever Origin it claims.

    Under `make dev` Electron **does not spawn a sidecar**: `KUBE_INS_DEV_RPC` tells `main.cjs` to attach to the one `dev.cjs` already started (otherwise dev ran two backends, the second being a stale release binary from `build/bin/`). It also omits the `--kube-ins-rpc-url` argument in that mode, so `wailsBridge.ts` opens `/events` at `location.host` and lets Vite proxy it — pointing the socket straight at the Go port would fail the Origin check for the *page's* origin.

    Packaging is `make pkg-electron-{linux,windows,mac,all}`, with the Go binary as an `extraResource` and the frontend *not* duplicated (the sidecar embeds and serves it). The Linux package is named `kube-inspector-electron` so it cannot overwrite nfpm's `/usr/local/bin/kube-inspector`. macOS is per-arch on purpose — a universal dmg would embed two ~262MB Go binaries. Note `make electron-frontend` still shells out to `wails generate module`, because `npm run build` runs `tsc` against the gitignored `frontend/wailsjs` types.

    **Electron is the shipped GUI. Wails is development-only and is no longer packaged** — `make dev` / `make build` still drive it for debugging against the system webview, but every `pkg-*` target and every CI release job produces the Electron build.

    **The split is: electron-builder *builds*, nfpm *packages*.** on Linux electron-builder produces only the app tree (`dir`), and deb/rpm come from nfpm (`build/nfpm.yaml` — one config, package name `kube-inspector`, installed to `/opt/kube-inspector` with a `/usr/bin` symlink). electron-builder's own deb/rpm targets shell out to `dpkg`/`fakeroot`/`rpmbuild`, which do not exist on Fedora or any non-Debian machine; nfpm is pure Go and has no such dependency.

    Four consequences worth knowing before touching this:
    - electron-builder's output goes to **`build/electron/`, not `dist/`** — it holds `linux-unpacked/` (~523MB of intermediate tree), and CI does `aws s3 sync dist/` to the public bucket. **`dist/` must contain shippable artifacts only**; each `pkg-*` target copies just its finished artifact across.
    - `chrome-sandbox` must be **setuid root** or the app aborts at startup ("SUID sandbox helper binary … not configured correctly"). nfpm refuses a second contents entry for a path its `tree` already supplied, so this is done in `build/electron-postinstall.sh`.
    - `artifactName` is overridden because `productName` contains a space, which would be percent-encoded in the download URL.
    - **The deb/rpm metadata version is `PKG_VERSION`, not `VERSION`**: a prerelease suffix goes after a tilde (`1.0.0-rc.1` → `1.0.0~rc.1`). Written as `1.0.0-rc.1`, dpkg reads `rc.1` as a Debian revision and rpm as extra segments, and both rank it *above* `1.0.0` — the release then looks like a downgrade, which the updater's `apt-get`/`dnf -y` refuse. nfpm therefore names its output after `PKG_VERSION`, and `build.yml` (`make print-pkg-version`) renames it to the published `${VERSION}` names, which the manifests and docs use.

    The packages declare **no `libwebkit2gtk`** — dropping it is the whole point — but they do declare the system libraries Electron links (`build/nfpm.yaml` `overrides`): deb by package name with the `t64` alternatives, rpm by soname (`libgtk-3.so.0()(64bit)`, …) so one list resolves on Fedora, RHEL and openSUSE. The list is the binary's `readelf -d` NEEDED entries, not electron-builder's stale default; re-derive it after an Electron major bump. `xdg-utils` is a Recommends (called, not linked), because it is the one entry a machine already running the app may lack. That also collapsed the release matrix: there is no longer a per-distro build (the old `build-linux-24` CI job existed solely for the webkit2gtk 4.0/4.1 split), and `build/dmg-builder/` is gone because electron-builder makes the dmg. Sizes: ~180MB deb/rpm, 523MB installed.

**Key Patterns**:
- Business functions call repository constructors each time (not singletons).
- All resource-fetching business functions take `clusterName string` as their first parameter and call `NewK8sClientForCluster(clusterName)` so that each panel is pinned to the cluster it was opened with. The controller passes `clusterName` through from the frontend call.
- `clusterName` flows: Dockview panel params → frontend component → Wails call → controller function → business function → `NewK8sClientForCluster(clusterName)` → service function.

### Frontend Architecture (React)

```
frontend/src/
├── main.tsx (Vite entry point, routes and global setup)
├── pages/
│   └── main/appmain.tsx (main app layout)
├── components/
│   ├── workspace/
│   │   ├── DockviewContainer.tsx (panel manager, routes panel IDs to components)
│   │   ├── FloatableTab.tsx (custom Dockview tab header — drag out or right-click to move a panel)
│   │   ├── TabInstanceBridge.tsx (zero-render bridge: wires InstanceContext → TabContext)
│   │   ├── ViewPanel.tsx, YamlEditorPanel.tsx, ApplyYamlPanel.tsx, etc.
│   ├── transfer/
│   │   └── InstancePickerMenu.tsx (portal context menu: undock / another window / another instance)
│   ├── pod/, deployment/, networkpolicy/ (resource-specific views — thin configs over ResourceListView)
│   ├── shared/
│   │   └── ResourceListView.tsx (generic list shell: toolbar + DataTable + delete dialog + toast)
│   ├── terminal/ (xterm.js wrapper)
│   ├── logs/ (react-logviewer wrapper)
│   ├── cluster/ (cluster selection UI)
│   └── menu/ (sidebar navigation)
├── contexts/
│   ├── ClusterContext.tsx (manages cluster list, active cluster, connection health checks)
│   ├── TabContext.tsx (manages dockview panel lifecycle and routing)
│   └── InstanceContext.tsx (multi-instance discovery, panel transfer via IPC hub)
└── lib/ (Monaco editor theme, utilities, useResourceList.ts, usePanelActive.ts, wailsBridge.ts)
```

**Shared resource-list scaffold**: Almost every resource view (`pod`, `deployment`, `service`, `role`, …, ~21 of them) is a thin config over two shared pieces instead of a hand-copied DataTable clone:
- `lib/useResourceList.ts` — a generic hook owning the fetch/poll loop, filter/selection state, the multi-select delete flow (with toasts), and `usePanelActive`-based visibility gating (polling pauses while the Dockview tab is backgrounded). Effect deps are `clusterName`/`pollInterval`/active, so it does not rely on remount-per-tab to pick up cluster changes.
- `components/shared/ResourceListView.tsx` — the presentational shell (toolbar, `DataTable`, delete `Dialog`, `Toast`) that calls `useResourceList` internally and takes a `columns` render-prop (`{ items, buildInOptions }`). Pass `deleter`/`deleteLabel` for deletable resources, `dataKey` when names collide across namespaces. `rowExpansion={{ template, canExpand? }}` turns on PrimeReact row expansion (toggler column + Expand all / Collapse all in the toolbar; expanded state is keyed by `dataKey`, so it survives a poll) — `resourcequota/main.tsx` uses it for each quota's per-resource Used/Hard/Remaining/usage sub-table, and `limitrange/main.tsx` for the full spec (one row per type × resource, the Type cell merged with `rowGroupMode="rowspan"`, so that sub-table is deliberately unsortable). Style a sub-table with `className="rlv-subtable"` (global rules in `theme-monolith.css`). Cell vocabulary: a row's icon buttons are `shared/RowAction` (its `label` is required — it is the accessible name), a state is `StatusLamp`, a count ("2/3" ready, data keys) is `shared/CountCell` (plain tabular figures, tinted only when bad), a copied identifier column (IP, port, selector) gets `bodyClassName="cell-mono"`; plain labels are plain text, not `Tag`s. An empty cell's "—" is `.cell-empty`, a value worth a second look (restarts) is `.cell-warn` / `.cell-err`, and a per-row colour (a container's state) goes in as a `--dot` custom property read by a class — inline `style` is for sizes and positions computed from data (column widths, a gauge needle), never for colour or type. A virtual-scrolled table's `itemSize` must be `ROW_HEIGHT` from `lib/tableMetrics.ts`, which mirrors the CSS `--row-h` — a mismatch renders rows at the wrong offsets once scrolled. It **switches the virtual scroller off** for that list, because the scroller lays rows out at a fixed `itemSize` that an expanded row breaks; keep it to lists that stay short.
**Pod detail panel** (`components/pod/detail/`, after Lens): a single click on a pod row opens a detail panel beside the list — a CPU/Memory usage chart, the pod's properties as a label/value list (labels, annotations, controller, status, conditions, tolerations, affinities, referenced Services/Secrets/ConfigMaps/PVCs), then a section per init/regular container and the volumes. `ResourceListView` supports it through `onRowClick` (which also switches selection to checkbox-only, and ignores clicks on a row's own controls) and `activeRowKey`; the split and its draggable handle live in `pod/main.tsx`, the width in localStorage. The panel re-polls `GetPodDetail` (`services/podDetailServices.go`; only the pod `Get` is fatal, RBAC failures on the side lookups leave a section empty) and `GetPodContainerUsage` every 5s while `usePanelActive`; metrics-server keeps only the latest sample, so the chart's history is what the open panel has collected. Every object it names links to that object's YAML via `openYamlPanel`'s `titleView`, because the tab is otherwise titled after `referencePanel`'s view (a ConfigMap would read "Pods • …"). The active row's highlight sits on the `tr` and is opaque: the frozen action cell inherits the row background, and a translucent one let scrolled cells show through.
**ConfigMap / Secret editor** (`components/shared/dataEditor/`, behind the `configMapEditor`/`secretEditor` panels, which are thin wrappers): keys on the left, the selected value in Monaco on the right, and a save that always goes through `ReviewDialog` (per-key diff, then `SaveDataObject(..., dryRun=true)`; Save stays off until it passes). Backend: `services/dataObjectServices.go` (`GetDataObject`/`SaveDataObject`/`GetDataConsumers`/`InspectTlsPair`), one path for both kinds. Rules that are load-bearing:
- **Values cross as base64, both ways.** The old `GetSecretData` returned `string(bytes)`, JSON turned non-UTF-8 into U+FFFD, and the next save wrote that back over *every* key — a keystore was destroyed by editing an unrelated key. `DataEntry.Binary` marks a ConfigMap `binaryData` key or a non-UTF-8 Secret value; the editor never decodes those, so untouched bytes go back exactly. A ConfigMap value that is not UTF-8 is stored in `binaryData` even if unmarked.
- **Saves carry the `resourceVersion` the editor loaded** and fail as `DataSaveResult{Code: "conflict"}` rather than overwriting; "apply mine" replays the draft's key operations onto the latest version (`dataEditorModel.rebaseDraft`). Outcomes are codes (`conflict`/`immutable`/`invalid`/`rejected`) so the frontend never matches error text.
- **"Used by"** groups pods by top-level owner (`resolveOwner`, plus Job→CronJob); `env`, `envFrom` and `subPath` mounts set `NeedsRestart`, plain volume mounts do not (the kubelet refreshes those). After a save the dialog offers `RestartWorkload` for Deployments/StatefulSets/DaemonSets only.
- **Monaco models live under `PLAIN_YAML_PATH`** (`lib/k8sYamlIntellisense.ts`), which the Kubernetes schema completion, hover and markers skip — otherwise an `application.yaml` value gets `apiVersion`/`kind` suggestions. One model per key and external change (`revs`), so each key keeps its own undo history. `monacoBootstrap` also registers the `ini`, `shell` and `xml` grammars for config files.
- **Unsaved changes** are registered by panel id in `lib/unsavedChanges.ts`; `FloatableTab` asks before closing *or moving* such a tab (a move cannot carry the draft).

**New Secret form** (`components/secret/create/`, Dockview type `secretCreate`, id `secret-create:${cluster}`, opened by the Secrets list's "New Secret" key): a form per Secret type (Opaque, TLS, Registry, basic-auth, ssh-auth, custom) over the pure `secretCreateModel.ts`, laid out as Definition | Data from a 980px *panel* width (`@container secret-create`, like `pod-detail` — a Dockview split narrows the panel, not the window) and as one column below; backend `App.CreateSecret(cluster, SecretDraft, dryRun)` → `services/secretCreateServices.go`, which reuses `decodeEntries`, so values cross as base64 exactly as in the editor. Load-bearing details:
- **An empty required field blocks the review in the form, not on the server.** The API server only checks that `tls.key` or a basic-auth key *exists*, so an empty one would be created; `formProblems` catches it, and an empty optional field is left out of the draft rather than sent empty.
- **Every type keeps its fields while the tab is open**, so switching type loses nothing; Opaque and custom share one set of rows. `DockerConfigForm` reads `initial` once and owns its rows, so it stays mounted and is hidden — on a bare wrapper, because `.dlg-field`'s `display: flex` beats `[hidden]`.
- **Multi-line secret values are a `MaskedTextarea`** (`-webkit-text-security`), never `SecretInput`: a one-line input drops a pasted PEM's line breaks.
- **Files go where their content says** (`placeFiles`): a TLS certificate/key or an ssh private key to its field by PEM header, anything else becomes a key named after the file (`fileKey`/`fileToValue`, shared with the editor).
- **The tab closes on success**, so it reports through `createdEvent.ts` (in-window event) and the list's `NewSecretButton` shows the toast in the list's own `Toast` (`toolbarExtra` receives `toastRef`) and reloads.

When adding a resource, follow this pattern (see "Adding a New Resource Type"). Only genuinely bespoke layouts stay hand-written: `node/main.tsx` (cards + cordon/drain), `events/main.tsx` (zustand store), `monitoring/main.tsx` (dashboard).

**State Management**:
- **ClusterContext**: Loaded on app startup, persists active cluster selection. Polls `CheckClusterConnection()` every 20 seconds.
- **TabContext**: Manages Dockview API for opening/closing panels. Each resource type (pods, deployments, etc.) opens as a panel.
- **InstanceContext**: Polls `GetInstances()` every 3 seconds. Listens for `tab:received` Wails event and calls the registered `onPanelReceived` callback. `TabInstanceBridge` wires this to `TabContext.openReceivedPanel`.
- **Zustand stores** (`frontend/src/stores/`): React Context holds app-wide state; per-tab view state that must survive a tab close/reopen uses Zustand instead. `eventsStore.ts` is the reference example — a `persist`-middleware store keyed by `events:${clusterName}` so each cluster's Events tab keeps its rows, filters, and toggles across app restarts (persisted to the Wails webview's localStorage). New persistent per-tab state should follow this keyed-by-panel-id pattern rather than living in component `useState`. `metricsStore.ts` is the non-persisted counterpart — a plain (no `persist`) store, also keyed by cluster, holding the Monitoring dashboard's rolling time-series in memory only (ephemeral data that should reset on restart). `aiChatStore.ts` (persisted) holds the assistant's host/model plus, per cluster, its conversation (`chats`) and read-only switch, and the not-persisted `pending` prompts that "Ask AI" leaves; `aiPullStore.ts` (not persisted) holds model downloads, subscribed once per window so every assistant tab shows them; `themeStore.ts` (persisted) holds the selected theme. `activeViewStore.ts` (not persisted) holds the `view` of the focused Dockview panel, fed by `TabContext.registerApi`'s `onDidActivePanelChange`; the sidebar marks its active item from it, so the mark follows tab switches instead of the last sidebar click. It is a store rather than a TabContext field because that context's value is rebuilt every render and a per-tab-switch value there would re-render every list.

**UI Framework**:
- **Dockview** (v6): Resizable, draggable panel layout. Components are registered in `DockviewContainer.tsx` and instantiated by panel type string.
- **PrimeReact**: DataTable, Dialogs, Tags, Buttons, etc. Built on the `lara-dark-cyan` theme, but heavily re-skinned by `frontend/src/theme-monolith.css` — a single global stylesheet imported last in `main.tsx` that overrides `.p-*` selectors using the app's palette tokens (`--screen`/`--bezel`/`--ink`/`--accent`/`--ok`/`--warn`/`--err`/`--info`/…, defined and documented at the top of the file in its `:root`). **No component writes a color literal** — a tint is `color-mix(in srgb, var(--accent) 15%, transparent)`, so it follows the theme. lara's component rules sit inside `@layer primereact` (as does PrimeReact's own runtime CSS), so any unlayered rule in `theme-monolith.css` beats them whatever its specificity. A lara colour shows only where nothing of ours sets that property. Those gaps are closed by `src/theme-lara-tokens.css`:
  - It re-declares every colour literal lara hardcodes (slate `#1f2937` surfaces, white-at-87% text, the cyan accent) with our tokens, inside that same layer. It therefore beats lara and loses to everything in `theme-monolith.css`.
  - It is generated by `npm run theme:lara` (`scripts/lara-tokens.mjs`) and imported right after lara in `main.tsx`.
  - Re-run it after a primereact upgrade and never edit it by hand.
  - It is what keeps lara's dark-theme literals out of the light theme, where white text and slate panels would otherwise surface wherever we set no value. Two conventions ride on the primitives there: a `Button`'s **props choose its role** — no severity and not text/outlined/link is the *primary* action (accent fill; every one in the app is a Save/Apply/Create/Start), `severity="secondary"` or `outlined` is a neutral key, `severity="danger"` an outline that fills only on hover, `text` is quiet — so pick props by meaning, not by look. And a **state** (Running, Pending, Failed, a port-forward's status) is a `components/shared/StatusLamp.tsx`, which takes the same `severity` the list helpers already return and shows a coloured Codicon + text (`TONE_ICON`: ✓ ok, ⚠ warn, ⊗ err, ⓘ info, ○ idle — every tone a different glyph), never color alone; toasts and `ErrorBanner` draw the same icons, and a cluster's identity colour is `cluster/ClusterMark.tsx` (the server icon in that colour). The Pods list's per-container dots (`podStatus.ts::containerDotColor`, also in the exec picker and pod detail) are deliberately kept as dots — a dense row of icons read worse; `Tag` is left for labels that are not states (a Service type, an owner kind). **Style new PrimeReact components by adding global `.p-*` overrides to this file rather than per-component CSS**; match the Dockview tab look via the `.dockview-theme-monolith` rules in the same file. One trap lives there already: PrimeReact's `Button` always renders a zero-width `.p-button-label` (`&nbsp;`) even when icon-only, and a zero-width flex item still consumes `.p-button`'s `gap` — so every icon-only button drew its glyph `gap/2` left of centre until the `gap: 0` on the two `.p-button-icon-only` rules. It is invisible on a wide button and obvious as soon as a hover background is drawn around a small one.
- **Themes**: four palettes, all defined in `theme-monolith.css` as token blocks.
  - The default, `graphite`, lives in bare `:root` (no attribute). Its accent is the app logo's sky blue (`#58bde8`, a step calmer than the icon's `#69dbff`), and `--info` is a blue-lavender kept well away from it, because the two meet in links and in the CPU/memory trend charts. `daylight`, `last-samurai` and `god-of-war` are `html[data-theme="..."]` blocks that re-bind the same tokens, so every `.p-*` override re-skins automatically.
  - **To add a theme, add an entry to `THEMES` in the store and an `html[data-theme="id"]` variable block in the CSS.** Do not write per-theme component rules.
  - Depth is tokens too (`--recess`, `--press`, `--key-lift`, `--accent-lift`, `--screen-shade`, `--shadow-1..3`). Black at 35% reads as depth on graphite and as dirt on aluminium, so never write a literal shadow.
  - **Contrast is a property of the tokens.**
    - In every theme `--ink-3` clears AA (4.5:1) on every surface up to `--bezel-raised`. On `--bezel-high` (a selected row, a tooltip) secondary text uses `--ink-2`.
    - `scripts/ui/contrast_scan.py` measures every visible text node against its composited background across the capture screens in all four themes, and must report 0. Re-run it after touching a palette or adding a theme.
  - **`daylight` is the light theme, but code, logs and the terminal stay dark in it.**
    - Those surfaces carry the `dark-display` class.
    - The `:root` block's selector also matches `html[data-theme="daylight"] .dark-display`, which re-binds the whole dark palette there: background, text, selection, ANSI and widgets.
    - Monaco and xterm paint themselves, so they read colours through `displayColor()` in `lib/themeColors.ts`, which resolves tokens on a hidden `.dark-display` probe. Never use `themeColor()` for an editor: one root value would put daylight's graphite ink on a dark editor.
    - A recessed track inside a screen (minimap, a quoted error) is `--well`, not `--screen-dark`: it is darker than its screen in every theme but not a dark display.
  - `stores/themeStore.ts` (Zustand + `persist`, localStorage key `kube-ins-theme`) toggles `data-theme` on `<html>` and applies the theme synchronously at module load to avoid a flash.
    - With nothing persisted, it suggests a theme from `prefers-color-scheme` (`daylight` for a light OS, otherwise `graphite`) without saving it, so the suggestion follows the OS until the user picks one.
    - Old ids for the default migrate to `graphite`: `monolith` (before the redesign) and `sodium` (while the accent was orange). The store is at version 4.
- **PrimeReact stays on 10.x, and there is no primeicons.** PrimeReact 11 and primeicons 8 (2026-07-15) moved to PrimeTek's commercial "PrimeUI" licence — licence key, revenue/headcount eligibility, no redistribution — which cannot ship inside this GPL-3.0 app. 10.x is MIT and still patched. A bump to ≥11 is a licence violation, not a routine upgrade: `dependabot.yml` ignores it and `scripts/notices/` fails CI on it. primeicons was removed (nothing used its `pi` classes; every icon is `react-icons`) — do not re-add it for an icon. A move to another library (MUI was reviewed: its MIT Data Grid forces ≤100-row pagination and single-column filter/sort) was considered and declined for 1.0.
- **No MUI.** `@mui/material` / `@emotion/*` were removed in the UI redesign (its only use was a spinner). Do not add a second component library; the shared pieces in `components/shared/` cover what PrimeReact does not:
  - `Spinner` — the one looping indicator, only while work is running. Lists and panels with a shape use `ListSkeleton`/`PanelSkeleton` instead.
  - `RowAction` — every icon-only button (row actions, panel headers). `label` is required and becomes the accessible name; `severity="danger"` and `loading` are supported.
  - `StatusLamp` — any state. `markOnly` drops the visible text where the row already says what it is. `TONE_ICON` is the tone → icon map every state mark reuses.
  - `Toast` (`components/shared/Toast.tsx`) — the only import of PrimeReact's `Toast` (enforced by `no-restricted-imports`). PrimeReact 10 takes an icon only per message, so the wrapper adds the tone icon in `show`/`replace`; callers use it exactly like `primereact/toast`.
  - `Segmented` — a small exclusive choice.
  - `GraphChrome` — the Background/Controls/MiniMap trio for every reactflow panel. reactflow's stylesheet loads after ours, so overrides need a `.react-flow` prefix.
  - **Graphs colour node *kinds* with the categorical `--cat-1..6` tokens, never with `--ok/--warn/--err`** (an Ingress is not an error).
  - Panel headers (YAML, Describe, Apply, the key/value editors) use `.panel-toolbar` / `__label` / `__actions`, at 36px. List-like panels reuse `.rlv-toolbar` (40px).
  - Every focusable stop shows a ring (`--focus-ring`). Two need a workaround, both in the Focus block of `theme-monolith.css`:
    - A DataTable's scroll region takes a Tab stop, but Chromium paints positioned descendants (the sticky header, the frozen column) over an element's own outline. Its ring is therefore a `::after` overlay on `.p-datatable`.
    - The title-bar Menubar keeps focus on its `<ul>`, so the ring goes on the list until the arrow keys mark an item with `.p-focus`.
  - Dialogs use PrimeReact's own header (title, left-aligned) and `footer`, never a hand-built centred logo/title block. Content vocabulary lives in `theme-monolith.css`:
    - `.dlg-facts` is a `<dl>` of label/value rows; add `.dlg-facts__mono` for versions and identifiers.
    - `.dlg-form` / `.dlg-field` / `.dlg-label` / `.dlg-note` / `.dlg-error` are for forms.
    - `.dlg-actions` holds the footer buttons.
    - Rows on a dialog need `--line-strong`; `--line` is invisible on `--bezel-raised`.
    - `ClusterModal` is a native `<dialog>`, so its rule must zero the UA's `padding`.
    - A dialog's width is a class (`.confirm-dialog`, `.scale-dialog`, … with `min(…, calc(100vw - 32px))`), not `style={{ width }}`.
  - The AI assistant (`components/ai/AiAssistantPanel.tsx`) is a console log, not a chat:
    - Messages are left-aligned rows on `--screen`, and a user turn has the accent notch.
    - Tool calls are `StatusLamp` + mono name lines.
    - "Working" is an elapsed-seconds counter, not an animation.
    - A failed turn stores its reason in `ChatMessage.error` (rendered as an error lamp) rather than prefixing the text with an emoji.
- **Motion** is reactive only. Its rules live in `theme-monolith.css`:
  - Tokens: `--ease-out`, `--ease-in`, `--dur-in` (120ms), `--dur-out` (90ms), `--dur-move` (200ms). Use them instead of literal durations.
  - **The only looping animation is a spinner for work that is still running.** Do not add pulses, bounces or blinks.
  - Menus, dropdowns, popovers, dialogs and toasts open through the single "Opening and closing" block, which overrides PrimeReact's enter/exit classes.
    - Those overrides need no specificity boost: PrimeReact v10 puts its component CSS in `@layer primereact`, and unlayered CSS beats any layer. lara's component rules are in the same layer.
    - `--dur-in` must not exceed PrimeReact's own `CSSTransition` timeout (120ms for overlays). The `-enter-active` class is removed at that point, and anything longer is cut off.
  - There is no `scroll-behavior: smooth`. It only affects programmatic scrolls, and every one here (a log or the AI console following its tail, a restored scroll offset) has to be instant.
  - The one unprompted motion is the launch: the screens (`.dv-content-container`) light up once. `lib/motion.ts::markBoot()` sets `<html data-boot>` for the first render only.
  - A `prefers-reduced-motion` block at the very end of the stylesheet cuts every transition and animation to 1ms. Spinners are the exception: they slow down but keep turning.
    - xterm and Monaco draw their carets outside CSS, so they read `prefersReducedMotion()` from `lib/motion.ts`.
    - A new canvas-drawn or script-driven animation has to do the same.
- **Monaco Editor** (via `@monaco-editor/react`): YAML editing with schema-driven completion, hover and validation. The Kubernetes JSON schema is a **Go-embedded asset** — `business/schema.go` `//go:embed`s `internal/business/assets/k8s-schema.json` and serves it over Wails as `App.GetK8sSchema()` (no external schema fetch). Note the consumer is **`lib/k8sYamlIntellisense.ts`, hand-written against the Monaco API, not `monaco-yaml`** — that package is still in `package.json` but is imported nowhere, because the webview has no working web workers and monaco-yaml is worker-based (hence the `NoopWorker` stub).

  Two setup constraints, both from S14f: Monaco's wiring lives in **`lib/monacoBootstrap.ts`** and is imported by each editor panel for its side effects — never from `main.tsx`, since an eager `import 'monaco-editor'` there puts all ~3.6MB of Monaco in the entry chunk that every launch waits for. And `vite.config.ts` **aliases the bare `monaco-editor` specifier to `esm/vs/editor/edcore.main.js`** (the editor plus every editor contribution, minus the css/html/json/TypeScript language services and the ~80 basic-language grammars); `monacoBootstrap` adds back the one grammar the app needs. Import Monaco through the bare specifier so the alias applies — a deep `monaco-editor/esm/...` import bypasses it and silently pulls the full entry back in.

  Editor colors are the app palette, not `vs-dark`: `lib/monacoTheme.ts` builds a `kube-ins` theme from the CSS tokens and re-defines it on every theme switch. A new editor panel passes `theme={MONACO_THEME}` and `beforeMount={defineMonacoTheme}`, spreads `MONACO_BASE_OPTIONS` (Plex Mono, no ligatures) into `options`, and calls `useMonacoTheme()` — do not restyle Monaco from CSS. xterm takes the same `MONO_FONT` from `lib/fonts.ts`, which also starts the Plex Mono fetch at launch: both editors measure their character cells from whatever face is loaded when they open.
- **xterm.js**: Terminal emulation.
- **Onboarding tour**: A first-run guided tour via the `nextstepjs` library — steps are defined in `lib/tourSteps.ts` (`appTour`), rendered with the custom `components/tour/TourCard.tsx`, and mounted in `pages/main/appmain.tsx`. Steps anchor to `#tour-*` element IDs (e.g. `#tour-cluster-area`, `#tour-sidebar`, `#tour-workspace`) scattered across the layout components.

**Registered Dockview panel types** (in `DockviewContainer.tsx`):
`view`, `yamlEditor`, `terminal`, `applyYaml`, `logViewer`, `policyViewer`, `clusterResource`, `configMapEditor`, `secretEditor`, `secretCreate`, `podExec`, `roleEditor`, `roleBindingEditor`, `objectYaml`, `portforwards`, `toolbox`, `clusterHistory`, `objectHistory`, `migration`, `aiAssistant`

`FloatableTab` is registered as `defaultTabComponent` — it replaces the default Dockview tab header for all panels. A tab can be **dragged out of the window** or right-clicked for `InstancePickerMenu` (undock / another window of this process / another instance). `terminal`, `podExec` and `nodeShell` panels can move between **windows** of this process but never to another instance: all windows share one sidecar, so the session stays put — the source calls `DetachTerminalSession` / `DetachPodExecSession` (the backend keeps it alive for a 30s grace period, then closes it — for a node shell that deletes the helper pod) *before* sending, the panel arrives with `handoff: true`, and the panel calls `AttachTerminalSession` / `AttachPodExecSession`, which return the backend's output history plus a stream offset. `terminal:output` / `exec:output` events carry their end offset as a second argument so `createOutputGate` skips chunks already in the snapshot (`lib/terminalHandoff.ts`, `services/execHandoffServices.go`). A node shell can be moved while its pod is still starting: the history is shared by the `nodeShells` and `execSessions` entries and doubles as the grace timer's ownership token, and a failed connect is also emitted as `exec:failed:{id}` because the rejected promise only reaches the window that started it. See "Moving panels between windows and instances" below.

`GroupActions` is registered as `leftHeaderActionsComponent` — the "+" that opens a terminal or a blank YAML editor, the same pair the title bar's Open menu offers. Three things about it are not obvious:
- **`left`, not `right`.** dockview lays the header out as `preActions → tabs → leftActions → void strip → rightActions`, so the "left" slot is the one immediately *after* the last tab (VS Code's "+" position); `right` pins it to the far edge of the bar.
- **It activates its own group before opening.** `TabContext.openTerminal`/`openApplyYaml` call `api.addPanel` with no position, so the panel lands in whichever group is *active* — the same assumption the void-container double-click relies on. Without the `api.setActive()` a "+" in a split layout opens into the other pane.
- **The new panel is pinned to the nav panel's `ClusterBar` selection** (`activeCluster`), not to the cluster of the tab it was opened beside — these two panels are what a user reaches for to act on "the cluster I am working on". `activePanel.params.clusterName` is only a fallback, for the frames before `ClusterContext` has loaded its selection.
PrimeReact's `SpeedDial` is a floating-action-button component, so `theme-monolith.css` has to undo its `position: absolute` root (the anchoring moves to `.dv-group-actions`, whose `top: 100%` is the bottom of the *bar* rather than of the 22px button) and shrink the 4rem/3rem buttons. Note `direction="right"` is set for a horizontal row that the stylesheet then drops below the button and centres — **PrimeReact writes `flex-direction` as an inline style**, so the axis cannot be chosen from CSS; pick it with `direction` and never re-declare it in the stylesheet. The actions take that cluster's colour through a `--dial-accent` custom property set inline by `GroupActions` (the same idiom as `FloatableTab`'s `--tab-accent`), carried by the **border and a 14% fill only** — the icon stays `--ink`, so a hex the user picked freely from the colour picker never has to work as a glyph colour on a dark panel.

**Event Streaming**: The frontend listens to Wails events for real-time updates:
- `terminal:output:${id}` for terminal output
- `log:output:${sessionId}` for pod logs
- `tab:received` for incoming panel transfers from other instances (payload: `SerializedPanel`)
- `portforward:update` for port-forward status changes (one broadcast channel, payload: `PortForwardInfo`)
- `toolbox:change:${sessionId}` / `toolbox:stream-end:${sessionId}` for the Cluster History live stream (`App.StartToolboxStream`; see the toolbox notes)

These are emitted from backend functions via `a.emit()` in the controller (which reaches Wails' `runtime.EventsEmit()` or the RPC server's WebSocket, depending on the shell — see "Shell transport" above).

**Binding globals**: every file under `frontend/wailsjs` is a thin wrapper over two globals — `window.go.controller_app.App.<Method>()` and `window.runtime.<Fn>()`. Wails injects them; under a non-Wails shell `lib/wailsBridge.ts` installs equivalents backed by the RPC server (a `Proxy` for the ~150 methods, a reconnecting WebSocket for events). It is imported **first** in `main.tsx` and no-ops when Wails is present. Because it supplies the globals rather than replacing modules, all ~50 call sites and the generated `App.js`/`runtime.js` stay untouched — do not add a per-call abstraction layer on top. Note `EventsOn`/`EventsOnce` both delegate to `window.runtime.EventsOnMultiple`, so that is the method a shim must implement.

### Per-tab Cluster Isolation

Each panel is frozen to the cluster it was opened with:
- **Panel ID scheme**: View panels use `${view}:${clusterName}` (e.g., `pods:my-cluster`). Sub-panels use the cluster name in their ID too (e.g., `yaml:pod:my-cluster:ns/name`).
- **Tab title**: `${label} • ${clusterName}` (e.g., `Pods • my-cluster`).
- **`clusterName` stored in Dockview `params`**: All panel components destructure `clusterName` from `params` and pass it to every API call. Changing the global cluster via `ClusterBar` does not affect existing open tabs.
- **`referencePanel`**: When opening sub-panels from a list view, `referencePanel` is the view panel ID (`pods:my-cluster`). `TabContext.openYamlPanel` extracts the view key via `def.referencePanel.split(':')[0]` to build the title.

### AI Assistant (Ollama)

The assistant is a tool-calling agent over a **local Ollama** server (default `http://localhost:11434`; the frontend gates everything on `AiAvailable(host)`). It is not part of the per-resource triple convention.

- **One tab per cluster.** `TabContext.openAiAssistant(cluster)` opens Dockview type `aiAssistant`, id `ai:${cluster}`, from the ClusterBar's robot button and **Open ▸ AI Assistant**; there is no floating window any more. The conversation lives in `aiChatStore.chats[cluster]` (store v2; v1's single global history is dropped on migration, because which cluster each turn talked to is unknowable) and is sent with that cluster only — the old global chat ran a "delete it" from cluster A's history against whatever cluster was selected. A tab's session id is minted per mount and the tab calls `StopAiChat` when it unmounts, which is what releases a turn blocked on an approval nobody can now give. "Ask AI" entry points (row ⋮ menu, pod detail, log toolbar, event dialog, trivy fix plan) go through `components/ai/useAskAi`: prompt + object chips (`AiRef`) wait in the input, **never sent** for the user.
- **Agent loop** (`internal/ai/agent.go::RunChat`): a chat↔tool loop capped at `maxIterations` (8) round-trips; hitting the cap returns `ai.ErrToolLimit`, which the controller reports as `ai:done` `{reason: "toolLimit"}` (worded by the frontend), not an error. Replies **stream**, through `streamGuard`: prose goes out token by token, but from the first `{` or code fence on the rest of the iteration is held until it is known whether it was a tool call written as text — inline backticks are not held, or most answers would stop streaming at their first identifier.
- **Context window** (`internal/ai/context.go`). `num_ctx` is always sent: Ollama's default window is small and it cuts an overflowing prompt from the **front**, silently, which is where the system prompt and the prompt-mode tool protocol live. It is the model's advertised `context_length` capped at 16K (VRAM), read once per process together with the tools capability (`facts`, cached; failures are not cached). `FitHistory` drops whole oldest turns to fit — a turn is a user message plus everything up to the next one, so a tool call is never separated from its result. Tool results go to the model at ≤6000 bytes and to the frontend at ≤2000 (`TruncateResult`, with a "narrow the request" note); the frontend sends the latter back each turn and `ReplayToolCalls` rebuilds them as tool messages, so the model keeps what it learned instead of calling the same tools again.
- **Two tool-calling modes**: `business/ai.go` picks the mode from `ai.SupportsTools(host, model)` (queries the model's `tools` capability via Ollama `Show`). Native-capable models use Ollama's `tool_calls` field; others get the tools described in the system prompt (`ai.ToolSpec`) and their JSON-text replies are parsed by `parseTextToolCalls` — **raw tool-call JSON is never surfaced to the user**. Tool results go back as a `tool`-role message (native) or a `TOOL RESULT (...)` user message (prompt mode).
- **Tool registry** (`business/ai.go::aiTools(cluster)`): the single source of truth for what the model can do. Read tools return **compact projections**, not the UI structs (`list_pods`/`list_deployments`/`list_events` — warnings first —, `list_resources` as kubectl-style TSV via `GetResourceTable`, `get_object_yaml` with core Secret values hashed by `services.RedactedObjectYaml`, `describe_object`, `get_pod_logs`, `get_metrics`). `list_recent_changes` (toolbox history) is added only while toolbox answers for that cluster, checked with a 2s wait and a 60s cache so a down cluster never stalls a turn. **Mutating** tools (`delete_object`, `scale_workload`, `restart_workload`, `apply_yaml`) carry `Mutating: true` and a `Preview`: the agent dry-runs the action first (`services/aiPreviewServices.go`, real requests with `dryRun=All` — `applyTarget`/`applyOptions` are shared with the real apply so the preview judges exactly what will be sent). A rejected dry run goes **back to the model as the tool's error without asking the user**; an accepted one reaches the confirm card as an `AiActionPreview` (Before/After YAML per object, Secrets hashed), shown with `YamlDiff` and the cluster's name and colour. Add a tool by appending an `ai.Tool` here — no controller/binding change needed.
- **Read-only, per cluster, enforced in Go.** `StartAiChat(..., readOnly)` → `ai.ReadOnly(tools)`: a read-only chat is never even offered a mutating tool, and the system prompt says so. A cluster with no entry in `aiChatStore.readOnly` **is** read-only (`isReadOnly`); writes are opt-in per cluster from the tab's toolbar.
- **Controller streaming** (`functionBuilder.go`, "AI Assistant" section): `StartAiChat(sessionId, …)` runs the loop in a goroutine and pushes everything to the frontend as events suffixed with the session ID: `ai:token:${id}` (assistant prose), `ai:tool:${id}` (a `ToolEvent` activity line), `ai:confirm:${id}` (`{id, name, args, cluster, preview}` — the backend blocks on a channel until the frontend calls the confirm method), `ai:done:${id}` (`{reason}`), `ai:error:${id}`. Model downloads stream `ai:pull` / `ai:pull-done` / `ai:pull-error`, subscribed once in `aiPullStore` — never `EventsOff` a shared name from a tab, it drops every listener for it. Sessions are tracked in `aiSessions` so a new turn or a stop cancels the previous context.
- **Answers render as HTML-free Markdown** (`ChatLog.tsx` over `lib/inlineMarkdown.tsx`, which gained an optional code-span renderer): the system prompt asks for objects as `` `kind/namespace/name` ``, and a code span `components/ai/refs.ts::parseObjectRef` recognises becomes a link that opens Describe; tool lines link their target the same way.
- **Model management**: `ModelCatalog` merges Ollama's experimental recommendations + a `curatedModels` base list + locally-installed models; `ModelTags` hits the Ollama OCI registry (`registry.ollama.ai`) directly — including the anonymous bearer-token handshake — to list size/quant variants. `PullAiModel` streams download progress.

### Cluster Configuration

Clusters are stored as YAML files in `~/.kube-ins/` with a `.yaml` extension (e.g., `my-cluster.yaml`). The active cluster is tracked in `~/.kube-ins/.active`. When a cluster is selected via the UI:
1. Backend calls `SetActiveCluster(name)` which calls `SetActiveKubeconfig(path)`.
2. This updates the global active path used by `NewK8sClient()` / `NewK8sClientAndConfig()` / `NewMetricsClient()`.
3. Newly opened panels pass the selected cluster name through `clusterName` and call `NewK8sClientForCluster(clusterName)` directly — so the global path matters only for the cluster-management functions (listing clusters, checking connections, etc.).

### Logging & Diagnostics

Every process writes **logstash `json_event` v1** lines to **one shared daily file**,
`~/.kube-ins/logs/kube-inspector-<local-date>.log` (`0600`, directory `0700`): the GUI
backend, the TUI, *and* the Electron main process, told apart by `fields.role`
(`backend`/`cli`/`shell`) and `fields.pid`. One file rather than three because the failure
this exists to diagnose — the sidecar dying before it prints a URL — can only be read by
interleaving the shell's lines with the backend's by timestamp.

`internal/logging` is a **leaf package that imports only the standard library**;
`safego → logging` is the one intra-project edge pointing at it, and `logging → anything`
is forbidden (a cycle back through safego). Four rules are load-bearing:

- **Nothing ever writes to `os.Stdout`.** Stdout is the Electron protocol pipe carrying
  the RPC URL and shell token (`main.go:42,51`); one stray byte hangs the handshake for
  30s. The optional dev tee goes to stderr and `Init` forces it **off for `RoleCLI`**,
  because tview owns the screen.
- **`slog.SetDefault` is never called** — not in `init()`, not in `Init()`. That is the
  exact global Trivy's `pkg/log` `init()` takes over, which since Go 1.21 also swallows
  the standard `log` package. The package owns its own `*slog.Logger`; `main.go` and
  `cmd/tui/main.go` do `log.SetOutput(logging.StdlibWriter())` + `log.SetFlags(0)` to pull
  third-party `log.Print` output in without joining a fight over a process-global.
- **Call `logging.With(name)` at the log site, never in a package-level var.** A package
  var binds before `Init` runs and captures the discard handler permanently — silent, and
  the easiest way to kill a whole file's logging.
- **`L()` already has the `fields` group open**, so `L().With("logger", x)` produces
  `fields.logger`. `With(name)` is the only way to set the top-level logger name.

Mechanics worth knowing before editing: records are written with `O_APPEND` and **exactly
one `Write` per record** (that, not a lock, is what makes cross-process appending safe —
`slog.commonHandler` already guarantees one `w.Write` per `Handle`, so never wrap the
writer in a `bufio.Writer`); a record over 32 KiB is replaced by a valid truncation
notice; day rollover is a **deadline compare on each write, not a ticker** (a ticker does
not survive suspend); retention is **7 days with no size cap**, coordinated by a
`.retention` marker plus an `O_EXCL` `.retention.lock`, matching on a strict
`^kube-inspector-\d{4}-\d{2}-\d{2}\.log$` so nothing else in the directory can be
deleted. `electron/logfile.cjs` mirrors all of this in ~150 lines of dependency-free Node
and **must stay in sync** (local date in the name, UTC `@timestamp`, same sweep). It also
scrubs `kube-ins shell token <hex>` out of every line, because `rememberLog` is fed the
raw sidecar stdout and the export is a file users email.

**Diagnostics** is a singleton Dockview panel (`components/diagnostics/`, panel id
`diagnostics`, deliberately outside the `${view}:${clusterName}` scheme — it describes the
process, not a cluster) with Overview / Logs / Export tabs, opened from Help ▸ Diagnostics
and the About modal. Backend: `business/diagnostics.go` (report, concurrent health checks
via `safego.Go` writing into a pre-sized slice so row order is stable, log tail, zip
export) + `business/redact.go`. **Redaction order is mandatory** — `$HOME` → cluster names
→ secrets → base64 → URLs — and each step's ordering hazard is documented at the function;
40-char hex (git commits) survives while 64-char hex does not, because this app's RPC and
hub tokens are exactly that shape. `GetDiagnostics` leaves `Shell` and `Hub` empty:
`business` must not import `internal/ipc`, and only the controller knows its `Transport`.

`Transport` gained **`OpenLogFolder() error` (no arguments)** and `Kind() string`. The
zero-argument signature is the point: an `OpenPath(string)` would hand the renderer an
arbitrary-path-to-OS primitive, so each shell computes `~/.kube-ins/logs` itself. The
shell channel is now a generic `shellCall` over `saveFile` / `openLogFolder` /
`diagnostics`, and `electron/main.cjs` answers an unknown `req.type` with an error instead
of dropping it (dropping made a mismatched pair wait out the 2-minute timeout).

### TUI / CLI Mode

The `tview` terminal UI (`internal/tui/`) is an alternative front end that drives the **same `internal/business` functions** the GUI uses (no new service endpoints). It ships two ways:

- **Standalone CLI** — `cmd/tui/main.go` calls `tui.Run(...)` and imports **no Wails**, so `go build ./cmd/tui` produces a webview-free binary (output name `kube-inspector-cli`) with **no `libwebkit2gtk`/`libgtk` dependency**. Built/packaged by `make build-tui*` and `make pkg-tui-deb`/`pkg-tui-rpm` (separate `build/nfpm-cli.yaml`, no webkit `depends:`). Keep `internal/tui` + `cmd/tui` Wails-free — `grep -rn "wailsapp/wails" internal/tui cmd/tui` must stay empty.
- **CLI Mode inside the GUI** — the root `main.go` checks for a `--tui` flag *before* bootstrapping Wails; if present it runs `tui.Run(...)` and returns. The **Open ▸ CLI Mode** title-bar action mounts `CliModeOverlay.tsx` (fullscreen xterm.js) over the dockview/menu (which stay mounted underneath so their state survives). The backend `CreateCliModeSession` (`services/cliModeServices.go` → `business/cliMode.go` → controller) re-execs `os.Executable() --tui` in a **pty** (mirroring `terminalServices.go`), streaming `climode:output:{id}` and, on pty close, `climode:exit:{id}` so the overlay auto-restores the GUI.

**Patterns/caveats:** `registry.go::buildRegistry()` is the single place that maps each `view` to its `business.*` functions — add a resource by appending one `resourceDef`. Streaming reuses the GUI's callback functions directly (`StartLogStream`, `CreatePodExecSession`) — only the *controller* layer is Wails-bound. Importing `internal/business` transitively pulls Trivy → the TUI binary is large and **must** build with `GOEXPERIMENT=jsonv2`. The GUI CLI-mode pty relies on `creack/pty` (limited on Windows). Both the TUI and GUI read/write the shared `~/.kube-ins/.active`, so changing the active cluster in CLI mode persists for the GUI.

## Build & Run

> **`frontend/dist/.gitkeep` must stay tracked.** `main.go` embeds `frontend/dist`, and `wails generate module` parses that source to produce the TypeScript bindings — so on a fresh checkout the parse fails with `pattern all:frontend/dist: no matching files found` before `npm run build` (which needs those bindings to typecheck) has ever created the directory. The placeholder breaks that cycle. Vite empties the directory on each build, so `make electron-frontend` recreates it; keep it **empty** so builds never dirty the working tree. Note `/dist` in `.gitignore` is anchored on purpose: an unanchored `dist` also matches `frontend/dist`, and git cannot re-include a file whose parent directory is excluded.

> **Third-party notices are generated, embedded, and gate CI.** `scripts/notices/notices.mjs` (plain Node, no deps) collects the licence and NOTICE files of every Go module linked into either binary — `go list -deps` for linux, windows and darwin, GUI and `-tags tui` CLI, unioned, so any runner writes the same file — and every production npm package (frontend and electron lockfiles), identifies each licence (npm: the declared SPDX id; Go: signatures over the licence text, whitespace-tolerant), and fails on anything **unrecognised or GPL-3.0-incompatible**. `make notices` writes `internal/business/assets/notices/THIRD_PARTY_NOTICES.txt` (gitignored, ~1 MB, identical texts printed once); `internal/business/notices.go` embeds the directory, whose tracked `.gitkeep` keeps a plain `go build` compiling — such a build reports "no notices". Every packaging path runs it before compiling (`electron-frontend`, `build-tui*`), `build.yml` asserts each shipped binary's `--licenses` output, and the About dialog shows it (`LicensesDialog.tsx`, fetched on open via `GetThirdPartyNotices`). `make licenses-check` / the CI frontend job run the gate alone. An unrecognised licence is resolved in `scripts/notices/overrides.json` **with a reason** — but read it first: a proprietary licence looks exactly like "no license recognised" (primeicons 8 did), and that dependency has to go. A package that ships no licence file (dockview, `@vscode/l10n`) gets its upstream text there, pinned to the version's tag.

> **The build needs `encoding/json/v2`.** The Trivy scanner library pulls it in. Go 1.26 gated it behind the `jsonv2` GOEXPERIMENT; Go 1.27 — which `go.mod` requires since Trivy 0.76 — enables it by default. The `Makefile` still exports `GOEXPERIMENT=jsonv2` for every target and CI sets it in the workflow `env:`; it is harmless on 1.27. golangci-lint must be a release built for Go 1.27 (v2.15.0 in `ci.yml`): v2.12 panics in its IR builder on 1.27's standard library.

### Development

Use `make dev` rather than bare `wails dev` — it injects the app version from the latest git tag via ldflags:

```bash
make dev
```

This starts:
- Vite dev server on `localhost:5173` (frontend hot reload)
- Wails dev server on `localhost:34115` (Go methods accessible from browser devtools)
- Wails app window

**Frontend only** (if Go backend is unchanged):
```bash
cd frontend
npm run dev
```

### Building

```bash
make build           # current platform
make build-linux     # linux/amd64
make build-windows   # windows/amd64 (with NSIS installer)
make build-mac       # darwin/universal

make build-tui          # standalone terminal UI (current platform, webview-free)
make build-tui-linux    # kube-inspector-cli linux/amd64
make build-tui-windows  # kube-inspector-cli windows/amd64
make build-tui-mac      # kube-inspector-cli darwin/universal
```

Output goes to `build/bin/`.

The Makefile injects the version from git tags: `git describe --tags --abbrev=0` → `kube-ins/internal/business.appVersion`.

**Packaging** (requires `nfpm` on PATH):
```bash
make pkg-deb     # .deb package
make pkg-rpm     # .rpm package
make pkg-mac     # .dmg (runs build/dmg-builder/build.js)
make pkg-tui-deb # kube-inspector-cli .deb (no webkit dependency)
make pkg-tui-rpm # kube-inspector-cli .rpm (no webkit dependency)
make pkg-all     # all platforms (incl. the TUI deb/rpm)
```

Packages go to `./dist/`.

**Frontend build only**:
```bash
cd frontend
npm run build
```

### Documentation site (MkDocs)

The site wears the app's identity. `docs/stylesheets/extra.css` mirrors the default `graphite` tokens as `--ki-*` (bezel header, screen page, the accent blue only for the Download key and the current page, `--ki-info` (blue-lavender) links, IBM Plex via `theme.font` in `mkdocs.yml`), and the header/hero mark is `docs/assets/mark.svg`, the same drawing as the app's title-bar logo. Change a `--ki-*` value when the app's palette changes. The same rules apply as in the app: no gradients, glows, tracked capitals or pills.

The app screenshots in `docs/assets/screenshots/` (all but the TUI's `cli-pods.png`) are produced by `scripts/ui/docs_shots.py`. It drives a dev server with Selenium at 1728×1054 and device scale 2, and writes to the gitignored `scripts/ui/out/docs/` for review before they are copied over. Re-run it when the UI changes visibly.

The marketing/docs site lives in `docs/` (MkDocs Material, config `mkdocs.yml`, custom theme overrides in `overrides/` + `docs/stylesheets/extra.css`). Build/preview with the Makefile (needs `pip install "mkdocs-material[imaging]"` — the `imaging` extra + system Cairo/Pango libs are required by the `social` plugin that generates the `og:image`/`twitter:image` cards; the plugin is gated `enabled: !ENV [CI, false]` so a bare local `mkdocs serve` without those libs still works):
```bash
make docs-serve   # live-reload preview at http://127.0.0.1:8000
make docs-build   # build to ./site (gitignored), --strict
```
`docs-build` first runs `docs-downloads`, which substitutes the git tag into the (git-ignored, generated) `docs/downloads.md` and writes `docs/version.json` (consumed by the in-app update check). On a git **tag** push, the `deploy-docs` job in `.github/workflows/build.yml` builds the site and `aws s3 sync`s it to the Cloudflare R2 bucket root, while `upload-r2` publishes the release artifacts under `/dist` on the same bucket (served at `kubeinspector.com`). **`dist/` keeps only the newest 3 releases of each update channel** (stable = no prerelease suffix, beta = every release; the union is kept): `build.yml`'s last job calls `prune-dist.yml` → `scripts/release/prune_dist.py`, which deletes only files whose name carries a known `v*` tag version as a whole token (longest version first, so `1.0.0-rc.1` files are never taken for `1.0.0`), leaves anything unattributable alone, and aborts if either published manifest points at a version it would delete. A manual run from the Actions tab is a dry run by default. Its decisions are unit-tested (`make test-scripts`, CI docs job). Both R2 jobs need the `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` secrets and the `R2_BUCKET` variable.

**SEO / LLM discoverability**: the build emits several discovery files at the site root. `sitemap.xml` is auto-generated by MkDocs from `site_url` + the nav (every page is in the nav, so it is complete — nothing to hand-edit). `docs/robots.txt` is a static file (copied verbatim) that allows all crawlers, explicitly opts **in** the AI crawlers (GPTBot, ClaudeBot, PerplexityBot, Google-Extended, …), and points to the sitemap. `changelog.json` (every released version of `CHANGELOG.md` as `{version, date, summary, sections[{name, items}]}`, read by the in-app update dialog — written first in `on_post_build`, before the nav check), `llms.txt` (compact link index, grouped by nav section) and `llms-full.txt` (the whole docs corpus as one Markdown file) are **generated by `mkdocs_hooks.py`** (`on_nav` captures the nav; `on_post_build` writes both into `site/`) — they stay in sync with the docs automatically. Every page carries a unique `description:` front-matter (feeds `<meta name="description">`, the social cards, and the `llms.txt` bullets); `overrides/main.html` injects `SoftwareApplication` + `WebSite` JSON-LD. **When adding/removing/renaming a doc page, nothing extra is needed** — sitemap, llms.txt and llms-full.txt regenerate from the nav; just give the new page a `description:`.

## Key Dependencies

**Backend (Go)**:
- `wailsapp/wails/v2`: Desktop app framework, handles Go-to-JS RPC and event emission
- `k8s.io/client-go`: Kubernetes API client
- `k8s.io/metrics`: Metrics API client for node/pod resource usage
- `k8s.io/apimachinery`: Kubernetes data types
- `creack/pty`: Pseudo-terminal for terminal sessions
- `sigs.k8s.io/yaml`: YAML marshaling
- `gorilla/websocket`: WebSocket server/client used by the IPC hub
- `google/uuid`: Unique instance IDs for the IPC hub
- `github.com/aquasecurity/trivy`: Vulnerability scanner, imported as a library (pulls in `encoding/json/v2` → needs `GOEXPERIMENT=jsonv2`)
- `golang.org/x/mod/semver`: Semantic-version compare for the in-app update check
- `github.com/ollama/ollama`: Ollama API client for the local-LLM AI assistant (`internal/ai/`)

**Frontend**:
- `react`, `react-dom`, `react-router-dom`: Core framework
- `primereact`: Component library (MUI was removed — see the UI Framework notes)
- `dockview`: Panel layout manager
- `@monaco-editor/react`, `monaco-editor`: YAML editor (schema intelligence is hand-written in `lib/k8sYamlIntellisense.ts`; `monaco-yaml` is a leftover dependency that nothing imports)
- `@xterm/xterm`: Terminal emulation
- `@melloware/react-logviewer`: Log streaming viewer
- `reactflow`: Cluster graph visualization
- `chart.js`: Charts (node metrics, monitoring trends) — used via PrimeReact's `Chart` wrapper
- `zustand`: Per-tab state stores (`stores/`, see Zustand note above)
- `nextstepjs`: First-run guided onboarding tour (steps in `lib/tourSteps.ts`, custom card `components/tour/TourCard.tsx`)

## Common Tasks

### Adding a New Resource Type (e.g., Services)

1. **Create model** (`internal/models/serviceInfo.go`):
   ```go
   package models
   type ServiceInfo struct {
       Name      string
       Namespace string
       // ... other fields
   }
   ```

2. **Add service layer** (`internal/services/serviceServices.go`):
   ```go
   func GetServices(namespace string, client *kubernetes.Clientset) ([]models.ServiceInfo, error) {
       // Use client.CoreV1().Services(namespace).List()
   }
   ```

3. **Add business layer** (`internal/business/service.go`):
   ```go
   func GetServices(clusterName string) []models.ServiceInfo {
       client, _ := repository.NewK8sClientForCluster(clusterName)
       return services.GetServices("", client)
   }
   ```

4. **Expose in controller** (`internal/controller/functionBuilder.go`):
   ```go
   func (a *App) GetServices(clusterName string) []models.ServiceInfo {
       return business.GetServices(clusterName)
   }
   ```

5. **Create frontend component** (`frontend/src/components/service/main.tsx`):
   - `export default function ServiceListComponent({ clusterName, api }: { clusterName: string; api?: DockviewPanelApi })`
   - **Build it on `ResourceListView` (`components/shared/ResourceListView.tsx`) — do not hand-roll the DataTable/fetch/poll/delete/toast scaffold.** Render `<ResourceListView<models.ServiceInfo> fetcher={GetServices} createFrom={models.ServiceInfo.createFrom} deleter={DeleteService} .../>` and provide the `columns` render-prop (which receives `{ items, buildInOptions }` — use `buildInOptions('namespace')` etc. for `IN`-filter `MultiSelect` options). `ResourceListView` internally calls `useResourceList` (`lib/useResourceList.ts`), which owns the fetch/poll loop, `usePanelActive` visibility gating, and the multi-select delete flow. Pass `deleter`/`deleteLabel` only for deletable resources; omit for read-only ones. Use `dataKey` when names collide across namespaces (see `configmap/main.tsx`, keyed by a synthetic `_uid`).
   - Pass `clusterName` to all `openYamlPanel` / `openLogPanel` calls (via `onRowDoubleClick` and column action bodies) and include it in `referencePanel: \`services:${clusterName}\``
   - **Thread `api`**: `ViewPanel.tsx` must pass `api={api}` to the component so `usePanelActive` can pause polling while the tab is backgrounded.
   - Only resources with a genuinely different layout stay hand-written (e.g. `node/main.tsx` cards, `events/main.tsx` zustand store, `monitoring/main.tsx` dashboard). Everything else that is "a filterable table of a list endpoint" should use `ResourceListView`.

6. **Register in Dockview** (`frontend/src/components/workspace/DockviewContainer.tsx`):
   ```js
   const components = {
       // ...
       services: ServiceComponent,
   };
   ```

7. **Add menu item** (`frontend/src/components/menu/menuItems.tsx`):
   - Add to appropriate category (Workloads, Discovery, etc.)

### Debugging Wails Events

The frontend listens to Wails events. To debug:
```javascript
// In browser console
window.runtime.EventsOn('terminal:output:sessionId', (data) => console.log(data));
```

Backend emits via:
```go
runtime.EventsEmit(a.ctx, "event:name", payload)
```

## TypeScript & Wails Bindings

Wails auto-generates TypeScript definitions from Go structs and exposed methods. Located in `frontend/wailsjs/go/`:
- `controller_app/App.ts`: Generated from `internal/controller/functionBuilder.go`
- `models/`: Generated from `internal/models/`

After modifying Go methods or models, regenerate bindings:
```bash
wails generate bindings
```

## Testing

Three layers, and `make check` runs the first two exactly as CI does:

- **Go unit tests** (`go test ./...`, ~55 `_test.go` files across `internal/` and `toolbox/`): hermetic — `httptest`, fake clientsets, no cluster, no network. The self-updater is covered most closely because it hands a package to the package manager as root: download/resume/cancel, checksum verification, asset resolution, and `installCommand` (`selfUpdate_linux_test.go` — which installer is chosen, never run). A test that touches the Trivy scanner downloads its vulnerability DB and needs network.
- **Frontend unit tests** (`npm run test`, Vitest + Testing Library, `*.test.ts(x)` beside the code), plus `npm run typecheck`, `npm run lint` and `npm run i18n:check`.
- **Release smoke test** (`scripts/smoke/smoke.py`, `make smoke`): the Go backend started with `--serve` — the way the Electron shell starts it, frontend embedded — driven by headless Chrome against a real cluster under a throwaway `HOME`: the first-run dialog appears, a kubeconfig is added and saved to `~/.kube-ins`, the cluster bar shows it, the Overview start screen opens pinned to it (`DockviewContainer` waits for a *selected* cluster — opening on the empty first-run list pinned Overview to cluster `""` for good), and the Pods list shows an expected pod (`coredns` by default). `build.yml`'s `build-linux` job runs it on the **packaged** binary (`/opt/kube-inspector/resources/kube-inspector`, deb installed through `apt`) against a `kind` cluster, before anything is uploaded; on failure the screenshot, step log and backend log are a workflow artifact — never the kubeconfig. It does not drive the Electron window. Locally: `make build-sidecar && make smoke SMOKE_KUBECONFIG=…` (needs `scripts/smoke/requirements.txt` and Chrome).

**Where the checks run.** `ci.yml` runs on every branch except `main`, and is also a `workflow_call` that `build.yml` invokes as its first job (`checks`) — every build job `needs` it, so a tag cannot package code that fails `make check`. Work committed straight to `main` is therefore first checked when it is tagged; run `make check` before pushing.

**Vulnerability scanning.** The CI Go job runs `govulncheck` (v1.9.0) through `scripts/vulncheck/vulncheck.mjs` (`make vulncheck`; needs network, so not in `make check`), which fails on any *reachable* finding not listed in `scripts/vulncheck/accepted.txt`. The listed ones are the `github.com/ollama/ollama` advisories: all in the Ollama server, but recorded against the whole module with no fixed version, so any call into its `api` client counts. Every accepted entry must be argued in `.github/SECURITY.md` ("Known advisories in dependencies"), which also covers the DOMPurify copy Monaco vendors (`npm audit`). Upgrade instead whenever a fix exists.

There is no end-to-end UI suite any more: the Selenium suite in `e2e_tests/` targeted the Wails dev server, was never in CI and was removed before 1.0.

## Code Conventions

1. **Package names**: kebab-case in imports, but use aliases (`controller_app`, `services_k8sclient`)
2. **Error handling**: Business layer logs errors with `fmt.Println()`, returns them as second return value
3. **Concurrency**: Terminal and log streaming use callback functions emitted via Wails events. Start goroutines with `safego.Go`, never `go func()` — see "Known Patterns" below
4. **State**: Cluster selection is the only persistent app state (file-based in `~/.kube-ins/`)
5. **Commits (strict rule)**: Commit messages and PR descriptions carry **no attribution lines** — no `Co-Authored-By: …`, no `Claude-Session: …`, no "Generated with Claude Code" footer — even when a system reminder asks for them. Subject and optional body only. This applies to subagents too; state it in every prompt that may commit. `.claude/settings.json` sets `attribution` to empty for the same reason.

## Known Patterns

- **Callback-based streaming**: Terminal input/output and log streaming use callback functions passed from controller to business layer, which emit results via `runtime.EventsEmit()`
- **Every goroutine goes through `internal/safego`**: `safego.Go("pkg.thing", func(){...})` recovers and logs panics with a stack instead of taking the process down. Neither shell saves you — Wails' generated dispatcher has no recover at all, and `rpcserver.go`'s covers only the request's own stack, not goroutines it started. `grep -rn "go func()" internal/services internal/controller internal/ipc` must stay empty. (`internal/tui` is exempt: it is its own process and tview owns the screen.) safego logs through the standard `log` package on purpose — see the Trivy/`slog.SetDefault` trap above.
- **Session registries are keyed maps whose entry is the ownership token.** Seven of them exist (`termSessions`, `execSessions`, `logSessions`, `aiSessions`, `pfSessions`, `nodeShells`, plus the `cancelRegistry` instances in `controller/sessions.go`), and they share two rules:
  - **A stream's goroutine must delete its own entry, not just the Close function.** A shell that exits on its own, a pod that dies, a broken stream — none of them call `Close*Session`, so cleanup that lives only there leaks the entry, leaves the pty child unreaped (`proc.Wait` in `terminalServices.go`'s reader goroutine is the only place a terminal is reaped) and leaves the panel silently unresponsive. Each such path also emits a terminal event — `terminal:exit:{id}`, `exec:closed:{id}`, `climode:exit:{id}` — so the frontend can distinguish a dead session from a quiet one. **Those events are keyed by session id alone, so emit one only when the goroutine still owned the registry entry.** An unconditional emit reports the *replacement's* shell as dead: React StrictMode runs every panel effect as create → close → create under one id, which made a freshly opened terminal print "[shell exited]" and ignore all input.
  - **Remove by identity, never by key.** `defer delete(m, key)` deletes whatever is under the key *at that moment*, which after a restart is the replacement session's entry — stranding a live session that nothing can then find or cancel. This is what hung the AI chat's tool-approval dialog forever when a second turn started before the first finished. `controller/sessions.go::cancelRegistry` packages the fix for the controller's cancel-func maps (function values are not comparable, hence the `*cancelToken` wrapper); `services.releaseExecSession` does it for pod exec, where winning the map delete is also what makes the `sizeQueue.ch` close happen exactly once.
- **Port forwarding is owned by the process, not by a panel.** `services/portForwardServices.go` holds `pfSessions`, a registry that outlives every panel: the user starts `127.0.0.1:8080 → svc/api:80`, closes the tab and goes to work in their browser, so tearing the tunnel down on panel dispose would be indistinguishable from a fault. Only an explicit stop or process exit closes one — `business.StopAllPortForwards()` is wired into **both** shutdown paths in `main.go` (`serve()` before `srv.Close()`, and Wails' `OnShutdown`, which is a closure rather than a method because Wails binds every exported method of `App`). Five consequences worth knowing:
  - **Loopback only, and there is no parameter that changes it.** `portforward.NewOnAddresses(dialer, []string{"127.0.0.1"}, …)`, never `portforward.New` (which binds `localhost` and can include `::1`). A forwarded port is unauthenticated access to a cluster workload.
  - **The dialer is websocket-first with a SPDY fallback** (`NewSPDYOverWebsocketDialer` + `NewFallbackDialer`, what kubectl 1.30+ does): the plain SPDY upgrade is on its way out and some proxies already refuse it, while older API servers do not speak the WebSocket variant. It is built from the **streaming** rest config (`NewK8sClientAndConfigForClusterStreaming`) — the ordinary 20s request timeout would kill the tunnel mid-session.
  - **Reconnect is decided by target kind** (`reconnectForKind`): a workload or service target re-resolves its pod and reconnects with backoff, which is what makes a tunnel survive a rolling restart; a pinned Pod does not, because silently moving to a different pod answers a question the user did not ask. A reconnect **keeps the already-bound local port**, or the browser tab the user left open points at nothing.
  - **`run()` must report the first outcome when the tunnel becomes *ready*, not when `attempt` returns** — on the happy path that is when the tunnel *ends*, which leaves `StartPortForward` (and its RPC, and the dialog's Start button) blocked for the life of the forward. This shipped broken once and looked like a frozen app rather than a backend fault, so `pfSession` carries `resolve`/`attempt` seams purely to make it testable without a cluster, and `pfStartTimeout` is a backstop so the RPC always settles.
  - **A forward that never came up is reported through `StartPortForward`'s error; one that worked and then died keeps its registry row** with status `error` so the panel can show why. Only the second kind is a row the user has to act on.
  The UI side is a singleton `portforwards` Dockview panel (like `diagnostics`, deliberately outside the `${view}:${clusterName}` scheme — it describes the process, not a cluster), a `tb-pf` title-bar pill that subscribes via `stores/portForwardStore.ts` so the count keeps updating while the panel is closed, and a `portForward` prop on `ResourceListView` that adds the ⇄ button to the same trailing column as Describe. The backend pushes one **broadcast** `portforward:update` event — not suffixed with a session id, and deliberately **not** gated by `isPrimaryWindow()` the way `tab:received` is: every window of a shell shares one backend and therefore shares these tunnels. The TUI has the same actions (`F` to start, a `portforwards` view, `X` to stop) but is a **separate process with its own registry**, so its forwards are invisible to the GUI — and in the GUI's CLI Mode the pty dies with the overlay, taking them with it.
- **The local terminal goes through `ptyProcess`, and its shell is chosen by ID, never by path.** `creack/pty` has no Windows backend, so `services/pty.go` defines a small interface with `pty_unix.go` (creack/pty) and `pty_windows.go` (ConPTY written directly against `x/sys/windows`). ConPTY is hand-rolled rather than wrapped because the teardown order is the hard part: ConPTY keeps its output pipe open after the client exits, so a watcher goroutine closes the pseudo console on process exit, which is what lets the reader see EOF; an HPCON is freed kernel32 memory once closed, so `Resize` checks a flag under `mu`; and `STARTF_USESTDHANDLES` with null handles is **mandatory**, or the shell inherits the sidecar's stdout, which is the Electron protocol pipe. `services/shells*.go::discoverShells` lists the installed shells per OS (Windows: PowerShell 7 → Windows PowerShell → cmd, Git Bash, WSL with `WSLENV=KUBECONFIG/l`; macOS: login shell with `-l`, so a Finder-launched app gets Homebrew's PATH; Linux: `$SHELL` + `/etc/shells`, no args), and `App.GetAvailableShells` feeds the terminal toolbar's dropdown. `CreateTerminalSession(id, clusterName, shellId)` resolves `shellId` against that list (`resolveShell`) and falls back to the default for anything else, because terminal params can arrive from another instance over the IPC hub. Switching shells calls Create again under the same session id **without a Close first**: Create replaces atomically, while a Close→Create pair is two RPCs that can arrive in either order.
- **A node shell is a pod exec with a different command.** Kubernetes has no node-exec API, so `services/nodeShellServices.go` creates a privileged helper pod pinned to the node (`spec.nodeName`, `hostPID`/`hostIPC`/`hostNetwork`, a toleration for every taint) and then runs `nsenter -t 1 -m -u -i -n -p -- sh` in it. Three things make this cheap rather than a parallel subsystem: `podExecServices.go::startExecSession` takes the command as a parameter so both shells share one registry, one stdin pipe and one size queue; the controller emits on the **same** `exec:output:`/`exec:closed:` channels, so `WriteToPodExecSession`/`ResizePodExecSession` and the frontend's `ExecTerminal` need no node-aware branch; and `nodeShells` is a second ownership-token registry whose only job is deleting that pod exactly once — from the panel closing, the shell exiting, or setup failing half-way. Two non-obvious constraints: the entry is registered **before** `Create` returns (a panel closed during the 90s pod-startup wait must have something to cancel, and the creator deletes the pod itself when it finds it no longer owns the entry), and the delete runs on `context.WithoutCancel` because it is usually triggered *by* the cancellation it must survive — a leaked pod here is host root. Two details of the invocation are load-bearing: `nsenter` gets **short flags**, because busybox ships it as an applet and its long options are not always compiled in; and the host profile is sourced **non-interactively** (`sh -c '. /etc/profile; exec sh -i'`) rather than by a login shell, because `sh -l` is interactive and Fedora's `/etc/profile.d/gnupg2.sh` then runs `tty` — which cannot resolve the exec's pty once `-m` has left the container's devpts, so every session opened with `tty: ttyname error: No such device`. Sourcing by hand still gets `/usr/sbin`, `/sbin` and `LANG`.
- **Namespace filtering**: Some functions take `namespace=""` to fetch across all namespaces
- **Panel ID scheme**:
  - View panels: `${view}:${clusterName}` → e.g., `pods:my-cluster`
  - YAML panels: `yaml:${kind}:${clusterName}:${namespace}/${name}`
  - Log panels: `log:${kind}:${clusterName}:${namespace}/${name}`
  - Exec panels: `exec:${clusterName}:${namespace}/${name}:${container}`
  - Policy viewer: `policy:${clusterName}:${namespace}/${name}`
- **Error recovery**: Frontend gracefully handles Wails call failures and displays toasts
- **Moving panels between windows and instances**: A panel can travel to another **window** of this Electron process or to another **instance** (process). Both paths serialize it identically (`SerializedPanel`: `componentType` + `title` + `params`) and both end at `TabContext.openReceivedPanel`, but they are otherwise separate — because *windows are invisible to Go*. One Electron process spawns one sidecar, which mints one `InstanceID`, so a second `BrowserWindow` is **not** a second hub instance and cannot be addressed by `TransferTab`.
  - **Window → window** (undock, drag-out, or the menu's window entries): pure Electron IPC, `shell:undockPanel` / `shell:sendPanel` in `electron/main.cjs`, reached from React through `lib/shellWindows.ts`. The hub is not involved. An undocked window is seeded via `--kube-ins-initial-panel=<percent-encoded json>` in `additionalArguments`, which `DockviewContainer.onReady` opens instead of the Overview tab. It is percent-encoded rather than base64 because the preload is **sandboxed and has no `Buffer`** to decode with.
  - **A moved panel's `params` must survive structured clone.** The window path goes over Electron IPC, which throws `An object could not be cloned` on anything exotic and — because both the drag-out and the undock handler are `async`/void — fails *silently*, looking exactly like a dead feature. View panels store their sidebar icon as a **React element** in `params` (`TabContext.openTab`), so `FloatableTab.serialize()` strips `icon` and JSON round-trips the rest; `openReceivedPanel` looks the icon up again by `view` from `NAV_GROUPS`. The hub path never caught this because JSON drops a React element quietly. Keep new panel params to plain data.
  - **Instance → instance**: unchanged — `TransferTab(targetId, SerializedPanel)` → hub WebSocket → `tab:received`.
  - **Only window 1 listens to `tab:received`** (`isPrimaryWindow()` in `InstanceContext`). `Server.Emit` broadcasts to every `/events` client, and all windows of a process share one sidecar, so without this guard one transfer opens the panel in every window at once.
  - **Drag-out detection**: dockview runs tab drags on pointer events (`dndStrategy: 'pointer'`), so there is no `dataTransfer` to carry across a window boundary and no `setPointerCapture` (verified in `dockview-core@6.6.1`). `FloatableTab` therefore watches for a `pointerup` **outside the viewport** — which dockview ignores, having hit no drop target — and routes the panel itself. The inside/outside test uses client coords against `innerWidth/innerHeight` (window-relative, so DPI scaling and Wayland cannot skew it); *where* the pointer landed is resolved by `shell:windowAtCursor`, which reads `screen.getCursorScreenPoint()` in the **main process** for the same reason. Releasing over a sibling window moves the panel there; releasing over nothing opens a new window.
- **Electron windows are per-`event.sender`**: `main.cjs` keeps a `windows` Map, not a single `win`. Every `ipcMain` handler resolves its window via `BrowserWindow.fromWebContents(event.sender)` — a shared global would make the second window's titlebar drive the first. Instance names ("Instance 1", "Instance 2", ...) are still assigned by the hub server in connection order and broadcast to all clients.
- **Dockview tab insertion at index**: When opening a sub-panel (YAML, logs, exec, etc.) from within an existing panel, `positionAfter()` in `TabContext` uses `direction: 'within'` + `index: refIndex + 1` to insert the new tab immediately to the right of the source panel within the same group.
- **`FloatableTab` component type detection**: Uses `panelId.startsWith('cluster-resource-view')` (prefix match) rather than exact equality, because cluster resource view IDs encode the cluster name (`cluster-resource-view:${clusterName}`).
- **Module-level body helpers** (e.g., `DaemonSetActionsBody`, `NodeCard`): When a DataTable column body renderer needs `clusterName`, it must be received as an explicit prop — it cannot close over `clusterName` from the parent component since it is defined at module scope.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
