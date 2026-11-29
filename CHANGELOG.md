# Changelog

All notable changes to this project will be documented in this file.

## [v1.2.0] - 2026-11-29

The Overview now says whether anything in the cluster needs attention, and where. Secrets can be created from a form, and states across the app are marked with icons that read without their colour.

### Added
- **The Overview is a health checklist.** Below the counts, eight checks — Nodes, Workloads, Pods, Jobs, Volume claims, Warnings, Certificates and Security scan — each show their result, so a healthy cluster reads as a list of passed checks rather than an empty screen. A check that finds something opens into the objects concerned, worst first; each one opens its Describe, and the full list is one click away. A check you are not allowed to run says **No permission** on its own row while the rest keep working. The checks refresh every 30 seconds, and **Check now** runs them at once.
- **What the checks look at.** Nodes that are not Ready, under pressure or cordoned. Workloads with fewer ready replicas than they want, and a rollout past its deadline as an error. Pods the Pods list warns about, rated the way the Resource Graph rates them. Jobs that failed in the last day, and CronJobs whose latest run failed, however long ago. Pending or lost volume claims. Warning events of the last hour, grouped by reason. TLS certificates that have expired, cannot be read, or expire within 30 days — for short-lived certificates that renew themselves, within a third of their lifetime. And the latest vulnerability scan, with accepted risks applied, as a warning once it is a week old.
- **Create a Secret from a form.** **New Secret** on the Secrets list opens a form for Opaque, TLS, registry, basic-auth, ssh-auth and custom Secrets. Dropped files go where their content says — a certificate and its key to their fields, anything else to a key named after the file — and a `.env` file can be imported. Labels and annotations are part of the form. The Secret is checked with a dry run before it is created, and a name that is already taken is reported as such.

### Changed
- **States are marked with icons** instead of coloured dots: a tick for ok, a triangle for a warning, a crossed circle for an error, an `i` for information and an empty ring for idle. Each state has its own shape, so it reads without its colour. Notifications and error banners use the same icons, and a cluster's colour is shown on a server icon that carries an error badge while the connection is down. The Pods list's per-container dots are unchanged.
- **Usage gauges show capacity.** The CPU and memory gauges on the Overview, Monitoring and Nodes are split into one cell per core or GiB step, so a 2-core node and a 64-core node no longer draw the same bar; empty cells past 60% and 80% are tinted faintly. Every other progress bar is a flat rail.
- **The Overview no longer lists every node.** The Nodes check names the ones that need attention; the Nodes and Monitoring screens keep the full list. A count you are not allowed to read shows "—" instead of turning the whole screen into an error.
- **Restarting after saving a ConfigMap or Secret** closes the dialog and reports each restart in the editor.

### Internal
- `App.GetClusterHealth(cluster, force)` builds the checklist in one call. Its lists are served from the API server's watch cache. The TLS check is cached for 10 minutes, and the security check until its scan or exceptions change or the next accepted risk expires; `force` (**Check now**) bypasses both. The classifiers reuse the Resource Graph's pod, node and event diagnosis, and Secret data never leaves the backend.
- `GetClusterCounts` returns `-1` for a kind the user may not list.
- `App.CreateSecret(cluster, draft, dryRun)` carries values as base64, as the Secret editor does.
- `components/shared/Toast.tsx` wraps PrimeReact's Toast to add the tone icon, and `no-restricted-imports` keeps `primereact/toast` out of the rest of the app.
- OpenTelemetry modules 1.47.0, for GO-2026-6974 (an attribute length limit bypass in `go.opentelemetry.io/otel/sdk`, pulled in through Trivy).

---

## [v1.1.0] - 2026-11-09

Move a namespace to another cluster, its volumes included. **Cluster Migration** is the second tool in the Toolbox tab and the first part of the app that works on two clusters at once. Like the rest of toolbox it is a beta. This release goes with toolbox `1.0.0-beta.2`.

### Added
- **Cluster Migration (beta).** Copies one or more namespaces and the data on their volumes to another cluster, from the **Cluster migration** row of the Toolbox tab. The application keeps running while the data copies and stops only for the last difference, once you start the final switch. There is nothing to install: the app starts a short-lived worker on each side per volume and removes them at the end. Pods on the two clusters have to be able to reach each other. [Cluster Migration](https://kubeinspector.com/toolbox/cluster-migration/) has the details.
- **A check before anything changes.** It reads both clusters, writes nothing, and lists what would move, what the target lacks and what stands in the way: missing permissions, a Pod Security level of `restricted`, a volume used by a bare Pod or a DaemonSet, signs of Argo CD or Flux. For each object that already exists on the target you choose to keep it or overwrite it. An existing PersistentVolumeClaim can only be kept.
- **A final switch that waits for the last writer.** Workloads on the source stop, and the last copy starts only when no pod still has a copied volume mounted. If something keeps starting those pods, the switch stops and names it, with nothing started on the target. A switch that stops part-way can be continued or, until the target has started, abandoned, which starts the source again.
- **One status page afterwards.** Each workload and whether it is ready, each disk, what was skipped, and the addresses of LoadBalancer Services and Ingresses. Moving traffic stays with you, and the source stays stopped until you choose to start it with its earlier replica counts.

### Changed
- **The Toolbox tab has one row per tool**, and each row says what its own tool needs. Cluster Migration does not depend on the Helm chart.
- **Toolbox has its own section in the documentation:** an overview, [installing Cluster History](https://kubeinspector.com/toolbox/history-install/) and Cluster Migration. The install guide in the app links to the new page.
- **The toolbox chart can turn its tools on and off** with `tools.history.enabled`, on by default. Existing installs keep running as they are, `helm upgrade --reuse-values` included.

### Fixed
- **The toolbox chart's post-install notes** no longer tell you to open a web UI that toolbox does not have.

### Internal
- toolbox `1.0.0-beta.2` publishes a second image, `ghcr.io/opensourcemonkeys/kube-inspector-toolbox-migrator` (built from `toolbox/mover`). The app pins that version, so it has to be released first.
- toolbox's `/api/v1/info` also reports `tool` and `capabilities`, its Services carry `kubeinspector.com/tool`, and the app's discovery skips a Service labelled for another tool.
- `make -C toolbox e2e-migration` runs a real migration across two kind clusters.

---

## [v1.0.0] - 2026-11-08

Kube Inspector 1.0, the first stable release. From here on releases follow semantic versioning: a patch release fixes, a minor release adds without breaking what you rely on, and [Versioning and compatibility](https://kubeinspector.com/versioning/) says what an upgrade within 1.x keeps working. The stable update channel is the default from this release on, and only the latest release receives fixes.

The app is v1.0.0-rc.1 unchanged. Everything new since v0.21.0-beta — the licence notices under **Help ▸ About ▸ Licenses**, Linux packages that bring the libraries they need and update through apt or dnf, a way back from a crashed window, **Run now** for CronJobs, the first-run fixes, the system requirements and the removal of primeicons — is listed under [v1.0.0-rc.1](https://kubeinspector.com/changelog/).

### Changed
- **Only the newest three releases of each update channel stay downloadable.** When a release is published, older packages are removed from `kubeinspector.com/dist`; the checksums of every release stay on its GitHub release.

### Internal
- `build.yml` ends with a `prune-dist` job (`prune-dist.yml` → `scripts/release/prune_dist.py`) that keeps the newest 3 releases of the stable and the beta channel in R2's `dist/` and deletes older ones. It deletes only files attributable to a known `v*` tag, never what a published manifest points at; a manual run is a dry run by default.

---

## [v1.0.0-rc.1] - 2026-11-07

The first release candidate for 1.0. From 1.0 on Kube Inspector follows semantic versioning and says what an upgrade within 1.x keeps working. Most of this release is about shipping well: Linux packages that bring the libraries they need, the licence notices of everything inside the app, and a release pipeline that tests a build before it publishes it. It also fixes a first-run screen that stayed on an error. This candidate arrives on the beta channel; the same changes become 1.0 on the stable channel.

### Added
- **Open-source licences.** **Help ▸ About ▸ Licenses** lists every third-party component built into the app with its licence text. `kube-inspector --licenses` and `kube-inspector-cli --licenses` print the same.
- **A way back from a crashed window.** If a window's page process stops unexpectedly, the app offers to reload it — or to reload it with Diagnostics open, where the crash is logged — instead of leaving the window blank. Port forwards, scans and other windows are not affected.
- **System requirements**, in the installation guide: Linux with glibc 2.34 or newer (Ubuntu 22.04+, Debian 12+, Fedora 35+, RHEL / Rocky / AlmaLinux 9+), macOS 13 Ventura or newer, Windows 10 or 11. The desktop app on macOS is Apple Silicon only; the terminal UI also runs on Intel Macs.
- **Versioning and compatibility**, a new page in the documentation: what patch, minor and major releases may contain, what an upgrade within 1.x keeps, how toolbox fits in, the update channels, and which version receives fixes (the latest).
- **Beta marks for toolbox.** The Toolbox, Cluster History and Object History panels say that toolbox, the in-cluster recorder, is still a beta with its own version line, and what that means for compatibility.
- **Run a CronJob now.** **⋮ → Run now** on a CronJob creates one Job from its template and starts it immediately — the same Job `kubectl create job --from=cronjob/<name>` makes, owned by the CronJob and named `<cronjob>-manual-<suffix>`. It runs whatever the schedule, the concurrency policy or a suspended state says, after a confirmation. In the terminal UI it is `T` on the CronJobs list.

### Changed
- **Linux packages declare the libraries they need.** Install them with `sudo apt install ./kube-inspector-<version>-linux-amd64.deb` or `sudo dnf install ./kube-inspector-<version>-linux-x86_64.rpm`; anything missing — common on minimal installs and under WSL — is installed with the app instead of the app failing to start with `libnss3.so` not found.
- **In-app updates on Linux go through apt-get or dnf** where they exist, so a library a new version needs comes with the update. Systems without them still update through dpkg or rpm.
- **Release candidates sort before their release** in the Linux package metadata (`1.0.0~rc.1`), so updating from 1.0.0-rc.1 to 1.0.0 is an upgrade, not a refused downgrade. File names are unchanged.
- **The stable update channel is the default from 1.0 on.** If you never picked a channel, you move to *stable* by yourself once you run 1.0; if you picked *beta*, you keep receiving release candidates first.
- **The Toolbox panel no longer lists "Cluster migration"**, a tool that is not built yet.
- **About** names the shell the app runs on: Go, Electron and React.

### Removed
- **primeicons.** Version 8 of the icon font, which arrived with v0.20.1-beta, moved to a commercial licence that cannot be shipped inside a GPL-3.0 application. Kube Inspector never used its icons, so nothing looks different; v0.20.1-beta and v0.21.0-beta included it. PrimeReact stays on the 10.x line, which remains MIT-licensed.

### Fixed
- **The first-run Overview stayed on an error.** On a new install the start screen opened before any cluster existed and stayed tied to none, showing "try setting KUBERNETES_MASTER" even after a cluster was added. It now opens once a cluster is selected.
- **An empty workspace when no cluster was selected.** With clusters saved but none selected — or the selected one deleted — the app now selects the first one and opens its Overview.

### Internal
- `build.yml` runs the CI checks (`ci.yml`, now a reusable workflow) before any build job, so a tag can no longer package code nothing checked; work lands on `main`, where `ci.yml`'s push trigger does not run.
- A release smoke test (`scripts/smoke/`, `make smoke`) installs the built deb through apt and drives the packaged backend with headless Chrome against a kind cluster — first-run dialog, add the cluster, the start screen, the Pods list — before anything is uploaded. The unmaintained Wails-era `e2e_tests/` suite is gone.
- `scripts/notices/` generates the third-party notices embedded in both binaries and fails CI on any licence that is unrecognised or incompatible with GPL-3.0; `build.yml` checks every shipped binary's `--licenses` output.
- `govulncheck` runs in CI through `scripts/vulncheck/`, which fails on any reachable finding not reviewed in `accepted.txt`. The accepted ones — the Ollama module's server-side advisories — and the DOMPurify copy Monaco vendors are argued in `.github/SECURITY.md`.
- The Electron shell has its first unit tests (`npm test` in `electron/`), run in CI and `make check`.
- GitHub releases of tags with a prerelease suffix are marked as prereleases; only a stable release becomes Latest.
- Dependabot ignores `primereact` 11+ and `primeicons` 8+; `primereact` 10.9.9; `golang.org/x/net` 0.62.0.
- 1.0 ships unsigned; the documentation no longer promises code signing for it.

---

## [v0.21.0-beta] - 2026-11-07

A release about acting with confidence. The **Vulnerability Scan** has been rebuilt around one question — what do I fix first? — with a summary, a fix plan, scan history and a report for three readers. The **AI assistant** now lives in a tab per cluster, is read-only until you allow writes, and shows every change as a dry-run diff before it asks you. ConfigMaps and Secrets get a **real editor**, with a reviewed, dry-run save that can no longer damage values it did not touch.

### Added
- **A vulnerability scan that tells you what to fix.** A cluster scan now opens on four sections. **Summary**: Critical, High, Fixable and Coverage counters with the change since an earlier scan, a one-sentence verdict on how many critical findings sit in workloads reachable from outside, and the riskiest workloads with the reasons they rank there (exposed, runs as root, privileged, hostPath, host network). **Fix plan**: package upgrades, base-image rebuilds and misconfiguration fixes, ordered by what each one closes. **Findings**: the full misconfiguration, vulnerability and secret tables, with *new* marks and **Only new**. **Coverage**: which images were scanned, which were not, and why.
- **Scans that run on their own.** The scan runs in the backend, so closing the panel does not stop it; reopening the screen reconnects to it. Each distinct image is scanned once, however many workloads run it, and misconfigurations and secrets are scanned alongside. **Stop** now really stops the queued images.
- **Scan history and comparison.** The last 20 scans per cluster are kept. Pick an older one, or the scan to compare with; deltas count only what both scans could see, so an image that could not be scanned never shows up as a rise or a fall.
- **Accepted risks.** Accept a vulnerability (by CVE and image repository) or a misconfiguration (by check and workload) with a reason and an expiry date; accepted findings leave the counts and the fix plan until the exception expires. Secrets cannot be accepted.
- **A report for three readers.** **Report** exports one HTML file — a summary for management, the fix plan for developers and an audit appendix for compliance — in the app's language. It prints to PDF from any browser.
- **Private registries.** Images are scanned with the pod's own pull secret, then its ServiceAccount's. Only the one credential that matches the image's registry is used, and it is never stored, logged or sent anywhere else.
- **Optional "Ask AI" in the fix plan.** Off by default. When on, it opens the cluster's assistant with a question about that item already written; you read it and send it yourself.
- **An AI assistant tab per cluster.** The floating chat is replaced by a tab per cluster, opened from the cluster bar or **Open ▸ AI Assistant**, each with its own conversation. A tab only ever talks to its own cluster. Replies stream as they are written.
- **Read-only until you allow writes.** Each cluster's assistant starts read-only, and the model is not even offered a tool that changes anything. When writes are allowed, every delete, scale, restart or apply is first dry-run against the API server and shown as a before/after YAML diff with the cluster's name; a change the API server would refuse goes back to the model without asking you.
- **An assistant that can look around.** New read tools list any resource, read an object's YAML (Secret values hashed), describe it, read metrics and — when toolbox is installed — recent changes from Cluster History. Objects named in an answer link to their Describe panel.
- **"Ask AI" everywhere.** List rows, the pod detail, the log viewer, event details and the vulnerability fix plan can pre-fill the assistant with a question and the objects it is about. Nothing is sent until you press Enter.
- **A ConfigMap and Secret editor.** Keys on the left, the selected value in a full code editor on the right, highlighted by the key's extension (`.yaml`, `.json`, `.conf`/`.properties`/`.ini`, `.sh`, `.xml`), with broken YAML or JSON underlined. Each key is marked new, changed, removed or invalid. Add a key from a file, replace a value from a file, or save one to a file.
- **A reviewed save.** **Review and save** (Ctrl+S) shows the changes key by key with a diff, and the API server checks the exact write with a dry run first. If someone else changed the object after you opened it, the save is refused instead of overwriting theirs; **Apply mine to the latest** replays your changes onto the current version.
- **"Used by".** The editor lists the workloads that use the ConfigMap or Secret and how. After a save it offers a rolling restart of the Deployments, StatefulSets and DaemonSets that only read it at start (`env`, `envFrom`, `subPath`).
- **Secret-aware editing.** Values stay hidden until you show them, and can be copied without being shown. `kubernetes.io/tls` Secrets show the certificate's subject, issuer, names and expiry and whether the key belongs to it; `kubernetes.io/dockerconfigjson` Secrets are edited as a form.
- **Unsaved changes are kept.** Closing or moving a tab with unsaved edits asks first.
- **Force delete and grace period 0 for pods.** The pod delete dialog, in the list and the detail panel, offers both options, off by default and with the same meaning as the `kubectl delete pod` flags.

### Changed
- **AI context handling.** The assistant always tells Ollama its context window and fits the conversation to it, dropping the oldest whole turns, so the instructions at the start of the prompt are never silently cut off. Tool results are shortened and kept for later turns, so the model does not repeat the same calls.
- **Notifications** stay up for a length that follows their kind — short for a confirmation, longer for a warning or an error — instead of each panel picking its own.

### Fixed
- **Editing one key of a Secret could destroy the others.** The old key/value editor turned binary values (a keystore, a DER certificate) into text on load and wrote that text back over every key on save. Values now travel unchanged and binary ones are never decoded.
- **The Kubernetes schema suggestions** no longer appear inside a ConfigMap's `application.yaml`.
- **Several notifications were in English in every language**: in the cluster dialog, the CRD list, the diagnostics export, the network policy, role and role binding editors.
- **A scan whose end event was missed** no longer leaves the panel showing a running or stopping scan.
- **A workload moved to an image that could not be scanned** no longer reports its vulnerabilities as closed.

### Internal
- Trivy scan records are stored raw with a schema version, and every number the screen and the report show is computed from them (`services/trivyView.go`, `trivyFixPlan.go`), so old scans stay readable as the views change.
- A credentialed scan refreshes the vulnerability and Java DBs without credentials first and then runs with DB updates off, because Trivy would otherwise hand the pull secret to the DB registries too.
- The ConfigMap/Secret editor uses one backend path for both kinds (`services/dataObjectServices.go`); values cross as base64 in both directions. `GetConfigMapData`/`UpdateConfigMapData`/`GetSecretData`/`UpdateSecretData` were removed.
- `lib/toast.ts` holds the one table of notification lifetimes; `lib/unsavedChanges.ts` is the per-panel dirty registry `FloatableTab` consults.
- Monaco registers the `ini`, `shell` and `xml` grammars; models under `PLAIN_YAML_PATH` skip the Kubernetes intellisense.

---

## [v0.20.1-beta] - 2026-10-31

A maintenance release: every dependency brought up to date. Nothing in the app looks or works differently; underneath, the window runs on a newer Chromium, image scans use a newer Trivy, and the Kubernetes client libraries follow 1.37.

### Changed
- **Electron 45.** The desktop window now runs on Electron 45 (was 33), with its newer Chromium and the security fixes that come with it.
- **Trivy 0.76.** Image and cluster scans use Trivy 0.76.1 (was 0.71.1).
- **Kubernetes client libraries v0.37** (were v0.36): `client-go`, `api`, `apimachinery`, `metrics` and `kubectl`.
- **Ollama client 0.40** (was 0.30) for the AI assistant.

### Internal
- Go 1.27, which Trivy 0.76 requires: `go.mod`, CI and the contributor docs. 1.27 enables `encoding/json/v2` by default; the Makefile and CI still set `GOEXPERIMENT=jsonv2`, which is harmless. CI runs golangci-lint v2.15.0, because v2.12 panics in its IR builder on 1.27's standard library; the two new findings it reports are marked (gosec G703 on the log directory, staticcheck SA1019 on Trivy's deprecated `Severity`, still the only field that carries it).
- Wails v2.17.0, in `go.mod` and as the CLI CI installs. The generated bindings are unchanged.
- Frontend build on Vite 8 (Rolldown), `@vitejs/plugin-react` 6 and Vitest 4. Monaco 0.57 reorganised its ESM tree: the bare `monaco-editor` alias now points at `esm/vs/editor.js`, `monacoBootstrap.ts` registers the editor features and the YAML grammar from their new paths, and `tsconfig.json` maps the types with `paths`. primeicons 8 and the rest of the minor/patch group.
- electron-builder 26.18, which clears all 16 `npm audit` findings in the packaging chain. The two left in `frontend/` are the DOMPurify copy Monaco vendors; the advisories concern its `IN_PLACE` mode, which Monaco does not use.
- CI actions: `actions/download-artifact` 8, `actions/setup-python` 7, `softprops/action-gh-release`.
- `frontend/dist/.gitkeep` is tracked again, and a Vite plugin recreates it after every build, so a plain `npm run build` can no longer delete it and break the Go builds in CI.

---

## [v0.20.0-beta] - 2026-10-30

A release about knowing what happened in a cluster and what would happen next. **Cluster History** shows who changed what, when and through which path, with a diff of every change and a rollback that is checked with the API server before it writes anything. It reads from **toolbox**, a small recorder you install into the cluster with Helm. The **resource graph** has been rebuilt to find what is broken and to answer "what breaks if I delete this?" before you do.

### Added
- **Cluster History.** The new tools button in the cluster bar opens the cluster's **Toolbox**, and its first tool is the change history toolbox records: every create, update and delete, with the user, the time, the path it came through and a YAML diff. It opens on an **overview**: totals for the period compared with the one before, an activity chart stacked by create, update, delete and finalized (also readable as a table), and the most-changed resources, most active users and busiest namespaces. Clicking a column, a row or a name opens the changes it counts.
- **Filter changes by anything toolbox records.** Filter by namespace, resource, kind, name, user, verb, how the change was attributed, and a **changed path** such as `/spec/replicas` to see only scale changes. Pick a preset range or a custom one with a date and time. Hovering a namespace, user or object cell offers "filter by this". Times read as "5m" with the exact time on hover. Filters and the view you picked last for as long as the app is open.
- **Live changes.** On the first page of a range that runs to now, changes appear as toolbox records them rather than on a timer, falling back to polling against a toolbox that cannot stream.
- **History of a single object.** **History** in a list row's ⋮ menu, in the YAML, Describe and object YAML toolbars and in the pod detail opens a timeline of that one object. You can compare any two of its versions, or a version with the live object, and restore it to any point. An object deleted and created again under the same name stays on one timeline, with a divider where it was recreated. These entries are disabled, with the reason on hover, when toolbox is not installed or cannot be reached.
- **A rollback that is checked first.** Undo a change or restore a version, and the dialog first asks the API server for a dry run. Confirm stays off until the dry run passes. A namespace that no longer exists is named as such. Afterwards the list waits for toolbox to record the rollback itself and marks it. The rollback writes the stored version back in full, so fields added since are removed, and a concurrent edit makes it fail rather than be overwritten. Secrets cannot be rolled back, because toolbox never stores their values.
- **Rejected requests and users.** **Rejected** lists the requests the API server refused, page by page, with a detail panel: request URI, user agent, groups, impersonation and the full message. **Users** shows how many creates, updates, deletes and finalizations each user made.
- **Export.** The changes or rejected requests matching the current filter can be saved as CSV or JSON, up to 50,000 rows. Every row the filter matches is exported, not only the pages on screen. CSV cells that a spreadsheet would run as a formula are escaped.
- **Recording health.** Under the history tool: when each source last reported, which pod is recording and how many resource types it watches, how much of the last seven days was recorded, how changes were attributed over the last day, and what toolbox keeps and excludes. It opens by itself when something needs attention. Stretches in which nothing was recorded — no recorder running, ClickHouse unreachable, the recorder handing over to another pod — are drawn as **gaps** in the changes list, the object timeline and the activity chart, so a quiet period is never mistaken for one with no changes.
- **An install guide.** When toolbox is not installed, the Toolbox row shows the Helm command to install it, with this cluster's name already filled in, and links to the new **Toolbox** section of the documentation.
- **Cluster History in the terminal UI.** A Cluster History view lists the same changes: `F` filters by namespace, user, verb and age, `M` loads older changes, and `U` undoes a change after a dry run and a confirmation naming the object, the change and the dry run's answer.
- **A resource graph that finds problems.** Each object in the graph is checked against what it depends on, and problems are marked on the object and on the broken link. **Problems** steps through them, and **Only problems** hides the rest. It finds Secrets, ConfigMaps, PVCs and ServiceAccounts a pod needs but cannot find, Services whose selector matches no pods or no ready ones, target ports the pods do not expose, Ingress backends that are down, claims that are pending or lost, node pressure and cordoned nodes, and recent Warning events.
- **"What if it is deleted?" and "What if it fails?"** Right-click any object in the graph to see what else would be affected, and how: removed with it, broken now, broken on the next restart, or running with less capacity. It also warns when a volume's data would be deleted with it. The summary can be copied as Markdown.
- **Impact in delete dialogs.** The same summary appears in the delete dialog of the Pod, Deployment, StatefulSet, DaemonSet, ReplicaSet, Service, Ingress, ConfigMap, Secret, ServiceAccount, PersistentVolume, PersistentVolumeClaim and StorageClass lists.
- **More in the graph.** ConfigMaps and Secrets (names only, never values), ServiceAccounts, and PVCs with their PersistentVolumes and StorageClasses now appear with their links. Every link is labelled with how the object is used — a mount path, an env var.
- **A graph that keeps up.** The graph refreshes on an interval you choose. Objects that appeared, changed or restarted since you last looked are marked, and removed objects stay as faded outlines until marked seen. **Usage** overlays CPU and memory from metrics-server.
- **Graph views.** Group by namespace or by node, controllers collapsed into one box until expanded, a top-down or left-right layout, a finder, and a right-click menu with YAML, Describe, Logs and Copy name. Views can be saved by name per cluster, and the graph can be exported as SVG.

### Changed
- **The resource graph** is laid out in rows by kind and scoped to the namespaces you pick, with all its controls in one toolbar row. Clicking an object highlights only its own chain of dependencies instead of everything it touches.
- **The pod detail panel and the resource graph** now read a pod's references the same way, so they always agree on which Secrets, ConfigMaps and claims a pod uses. A missing pull secret is no longer reported as stopping a pod from starting: the kubelet skips it and pulls anonymously.

### Fixed
- **A tab dragged out of the window** is now drawn in the current theme's colours, with its cluster stripe. It used to show the colours of the old design.
- **The "pods failing" warning in the resource graph** was shown in English in every other language.

### Internal
- `toolbox/` is a separate Go module with its own release line: `toolbox-v*` tags publish the image `ghcr.io/opensourcemonkeys/kube-inspector-toolbox` and the chart `oci://ghcr.io/opensourcemonkeys/charts/kube-inspector-toolbox` through `.github/workflows/toolbox.yml`. The app reaches toolbox through the API server's service proxy with the cluster's own kubeconfig — there is no port-forward. It treats a 404 from an older toolbox as "not supported" rather than an error.
- The app version now comes from `v*` tags only (`git describe --match 'v[0-9]*'` in the Makefile and `mkdocs_hooks.py`). The `toolbox-v*` tags were being picked up as the app's version.
- The first Monaco `DiffEditor` in the app. `monacoBootstrap.ts` now refuses a worker, so Monaco runs its editor worker on the main thread; the old no-op worker stub left the diff waiting forever.
- Shared pieces extracted from the graph work: `lib/graphHighlight.ts`, also used by the Security Role Map; `lib/useSplitPane.ts`, also used by the pod list; and `services.podReferences`.

---

## [v0.19.0-beta] - 2026-10-18

A redesign release. Every screen has been redrawn around one idea taken from an instrument panel: a graphite frame — title bar, sidebar, tab strip, toolbars — with the content set into it as a darker screen. States read as lamps with a shape as well as a colour, the type is IBM Plex, and the one accent is the blue of the app's logo. Alongside it come a light theme, a log viewer that can follow every pod of a workload, and a shell picker for the built-in terminal.

### Added
- **A new look across the whole app.** The frame and the content are now visibly separate: the title bar, sidebar and tab strip are the frame, and lists, dashboards, YAML, logs and terminals sit inside it on a darker screen. Text is set in IBM Plex Sans, with IBM Plex Mono kept for values you copy — image references, IPs, ports, UIDs, YAML and logs. Labels and column headers are in sentence case rather than spaced-out capitals. The one accent colour, the sky blue of the logo, marks only what you act on: the primary button, the selected row, the focused control and the current tab.
- **Status lamps.** Every state — a pod's phase, a deployment's health, a port-forward, a health check, an event type — is shown as a lamp *and* a word, and the lamp has a shape as well as a colour (● ok, ▲ warning, ■ fault, ◆ info, ○ idle), so it reads the same for a colour-blind user. Coloured pills are kept only for labels that are not states, such as a Service type.
- **A light theme, Daylight.** An aluminium-grey frame around a near-white screen, with colours darkened until every text reaches WCAG AA contrast. Code, logs and the terminal deliberately stay dark in it, the way an instrument's display stays dark in daylight. On first launch the app follows your system's light or dark setting until you pick a theme under **Open ▸ Theme**; your choice always wins after that.
- **Logs for a whole workload.** Opening the logs of a Deployment, StatefulSet, DaemonSet, ReplicaSet, Job or CronJob can now follow **all of its pods at once**, each line prefixed with the pod it came from, or a single pod chosen from a list. For a pod, pick **all containers** or one — init and ephemeral containers included and labelled as such.
- **More control over a log.** How many lines to load (or the whole log), a time range from the last five minutes to the last 24 hours, the **previous** instance of a container (the run that crashed, not the one that replaced it), timestamps, line wrapping, follow, and colouring by log level (error, warning, info, debug). Copy all, save to file, clear and reconnect sit in the toolbar. Wrapping, timestamps, level colours, line count and time range are remembered between sessions.
- **Choose a shell in the terminal.** The terminal toolbar lists the shells installed on this machine and switches between them in place: PowerShell 7, Windows PowerShell, Command Prompt, Git Bash and WSL on Windows; your login shell on macOS, started as a login shell so Homebrew's `PATH` is there; `$SHELL` and everything in `/etc/shells` on Linux. The built-in terminal now also works on Windows, through the system's ConPTY.
- **Visible keyboard focus everywhere.** Every control that can take focus now shows a focus ring when reached with the keyboard, including the title-bar menu and the scroll area of a table, which had none.
- **Respects "reduce motion".** When the system asks for less motion, menus, dialogs and panels appear without animating. Spinners keep turning, more slowly, so work in progress never looks frozen.

### Changed
- **The default theme is now called Graphite**, and Last Samurai and God of War have been retuned: lifted off near-black, with a clear step between frame and screen, and secondary text raised to AA contrast. A theme chosen in an earlier version carries over automatically.
- **Resource lists** drop the striped rows and grid lines for single hairlines, at a steadier 32px row height. Status is a lamp, ready counts are plain figures tinted only when something is wrong, and owner kinds are plain text. An empty list says what is missing and offers **Clear filters** when a filter is the reason. **Delete selected** appears only once something is selected, and the confirmation lists the objects it will delete ("and 12 more" past eight).
- **Overview** is a single reading strip of counts that open their lists, cluster CPU and memory drawn as gauges with the 60% and 80% marks on the scale, and nodes as a compact list. A cluster without metrics-server shows a quiet "no data" state instead of a yellow warning.
- **Monitoring and Nodes** follow the same gauges; trend charts use thin lines with a faint fill and horizontal grid only. Node memory capacity reads as GiB instead of a raw `Ki` figure.
- **Tabs.** The active tab rises from the strip with rounded top corners and the screen's own colour, and the cluster colour runs along each tab's bottom edge. A background tab lifts slightly under the pointer. The tab strip of the panels along the top merges with the title bar.
- **The sidebar** groups are plain sentence-case headings, every view has its own icon, and the highlighted item now follows the tab you are on rather than the last item you clicked.
- **The AI assistant** reads as a console log: your turns are marked by an accent edge, tool calls are lamp-and-name lines, "working" is an elapsed-seconds counter rather than bouncing dots, and a failed turn shows its reason.
- **Dialogs** use one layout: a left-aligned title, facts as label/value rows, and the buttons in the footer. The update dialog shows the installed and available versions and a two-step progress rail.
- **Motion is quieter.** Menus, dropdowns, popovers, dialogs and toasts open on one short curve; nothing loops except a spinner for work that is still running. On launch the content screens light up once.
- **The pod detail panel** stacks each label above its value when the panel is narrow, instead of breaking words letter by letter.

### Fixed
- **Alternate themes no longer show the original turquoise** in focus rings, hover states and the update button.
- **The app no longer opens two Overview tabs** at launch; the start tab waits for the cluster list.
- **Apply YAML's output** was always shown in the warning colour, even after a successful apply; it now reflects the result.
- **The Add/Edit Cluster dialog** no longer draws a second frame around its header.
- **Strings that were never translated** — on the Overview, in the network-policy viewer, in Trivy scan messages and the port-forward dialog — now follow the selected language.
- **A terminal whose shell exits on its own** now says so, instead of leaving a panel that silently ignores input.

### Internal
- All colours, depth, radii, focus and motion come from tokens in `theme-monolith.css`; components and inline styles carry no colour literals. lara-dark-cyan's own hardcoded colours are re-pointed at the tokens by a generated stylesheet inside lara's CSS layer (`npm run theme:lara`), and lara's bundled Inter font is stripped from the build (about 0.7 MB).
- New shared components: `StatusLamp`, `RowAction` (every icon-only button, with a required accessible name), `Spinner`, `Segmented`, `Gauge`, `GraphChrome`, `CountCell`, `NoMetrics`. MUI and Emotion are removed.
- `scripts/ui/` holds the tooling used for the redesign: `capture.py` screenshots every screen in every theme, `contrast_scan.py` measures every visible text against its background (0 AA failures across four themes and 26 screens), and `docs_shots.py` regenerates the documentation screenshots.
- Logs: `StartLogStream` takes a `LogStreamOptions` (tail, since, timestamps, previous) and a new `GetPodLogContainers` lists a pod's containers by kind; the log buffer is capped per panel and says when older lines were dropped.
- Terminal: the local shell runs behind a small `ptyProcess` interface — `creack/pty` on Unix, ConPTY on Windows — and shells are resolved by ID from `GetAvailableShells`, never by path.
- The documentation site wears the same identity (Plex, graphite, the logo blue) and its screenshots were regenerated.

---

## [v0.18.0-beta] - 2026-10-04

A pod-inspection release. Clicking a pod now opens a detail panel beside the list that answers the questions which used to mean reading its YAML — what owns it, what it mounts, which Secrets and ConfigMaps it reads, why a container keeps restarting — with every object it names one click away. The update dialog now says what an update brings before you install it, and terminals can be moved to another window without losing their session.

### Added
- **A pod detail panel.** A single click on a row of the Pods screen opens the pod's detail to the right of the list; double-click still opens its YAML. At the top, a CPU / Memory chart of the pod's usage, sampled every five seconds while the panel is open, with the pod's limit drawn as a dashed line when every container sets one. Below it, the pod's properties: age, labels and annotations, the controller that owns it (with the top of the chain — a ReplicaSet's Deployment, a Job's CronJob), status, node, pod IP, service account, priority and QoS class, conditions (any that are not `True` are marked amber), tolerations and affinities behind a **Show** toggle, the Services whose selector matches the pod, and every Secret, ConfigMap and PersistentVolumeClaim it references anywhere — in a volume, an env var, `envFrom` or `imagePullSecrets`. Then a section per init and regular container: state with the waiting reason and back-off message, the last termination with its exit code, image and pull policy, ports, environment, mounts, probes with their timings, command and arguments, requests and limits, and live usage; and finally the volumes. Every name in the panel is a link to that object's YAML, with a describe button on hover. The header has Exec, Logs, Edit YAML, Delete (with a confirmation) and Close; the divider can be dragged to resize the panel, and its width is remembered. The panel refreshes every five seconds while its tab is on screen and stops when it is not. Environment values are shown as they appear in the pod spec; a Secret's value is never read, only its name and key.
- **"What's new" in the update dialog.** When an update is available, the dialog lists the release notes of every version it brings — including releases skipped in between — newest first, with older ones folded. Developer notes (the **Internal** section) are left out. The notes come from the website; if they cannot be fetched, the dialog links to the changelog page instead.
- **Terminals can move between windows.** A Terminal, pod Exec or node shell tab can now be dragged out to a new window, or into another window of the app, and it keeps running: the session stays alive and the new window replays its output before carrying on. Terminals still cannot move to a different Kube Inspector instance, since the session lives in this one. A terminal that no window picks up is closed after 30 seconds — for a node shell, that deletes its helper pod.
- **Resource quotas expand to their full breakdown.** Each quota row opens to a table of every resource it limits, with used, hard and **remaining** amounts and a usage percentage, tagged as it reaches 60, 80 and 100%. Remaining keeps the quota's own units (`2500m`, `5Gi`) and goes negative when a quota has been lowered below what is already in use.
- **Limit ranges expand to their full spec.** Each row opens to one line per type and resource with its min, max, default and default request — and now also `maxLimitRequestRatio`, which was not shown before.

### Changed
- **Clicking a pod row no longer ticks its checkbox.** Selecting pods for deletion is done with the checkboxes only, so opening the detail panel never marks a pod for deletion as a side effect. Clicks on a row's own buttons (Logs, Exec, the ⋮ menu) do not open the panel either.
- **The Monitoring charts no longer blink on every refresh.** They were rebuilt from scratch each time the dashboard re-rendered, which left the canvas empty for a frame or two on every poll; they are now created once and updated in place.
- **The CRD tree uses the app's standard text size**, matching the sidebar and the other lists.

### Removed
- **The Monitoring dashboard's "Take snapshot" button**, together with the `html-to-image` dependency it relied on.

### Internal
- The documentation build now also publishes `changelog.json` — every released version of `CHANGELOG.md` as structured data — beside `version.json`; the update dialog reads it through the new `GetChangelog` call, overridable with `KUBE_INS_CHANGELOG_URL` for local testing. Release notes are rendered by a small inline-Markdown renderer that never produces HTML, since the text comes from the network.
- New `GetPodDetail` and `GetPodContainerUsage` backend calls. Only reading the pod itself is fatal; if RBAC forbids reading its ReplicaSet or the namespace's Services, those parts of the panel are simply left empty.
- `ResourceListView` gained `onRowClick` / `activeRowKey` (used by the pod panel) and row expansion (used by resource quotas and limit ranges).
- Moving a terminal is built on new detach / attach session calls that keep the backend session alive across the move and hand the new window the output history with a stream offset, so no output is shown twice or lost.
- Unit tests cover the pod detail builder (including RBAC-forbidden lookups), the changelog version filter, the inline-Markdown parser, terminal session handoff, quota remaining amounts and the limit-range ratio.

---

## [v0.17.0-beta] - 2026-09-27

A terminal release. Every terminal in the app — the shell panel, a pod's Exec tab, CLI Mode — gained the interactions a terminal is expected to have: copy and paste that work, find, save the output, resizable text. And there is a new terminal to use them in, a root shell on a node, opened from the Nodes screen.

### Added
- **A shell on a node, from the Nodes screen.** Each node card gains a terminal button beside **Drain** that opens a root shell in the node's own process, network and mount namespaces — enough to read kubelet logs, check disk pressure or inspect `containerd` without leaving the app. Kubernetes exposes no node-exec API, so this works the way `kubectl debug node/...` does: a privileged helper pod is created in `kube-system`, pinned to the node with a toleration for every taint so a cordoned or tainted node still gets one, and the app then execs `nsenter` into PID 1's namespaces. The shell starts with the node's own environment, so `systemctl`, `iptables` and the rest of `/usr/sbin` are on `PATH`. The pod is deleted when the tab closes or the shell exits, carries an 8-hour `activeDeadlineSeconds` backstop in case neither happens, and is labelled `kube-ins/node-shell=true` so a leaked one is findable. A confirmation dialog explains the privilege before anything is created, and the terminal narrates pod creation, scheduling and the image pull so a slow start does not read as a hang.
- **Copy, paste, find and save in every terminal.** A right-click menu with Copy, Paste, Select all, Clear screen, Find, Copy all output and Save output to file, plus `Ctrl+Shift+C` / `V` / `A` / `K` / `F` for the same actions and `Ctrl++` / `Ctrl+-` / `Ctrl+0` for the font size. `Ctrl+C` does double duty: with text selected it copies and drops the selection, with nothing selected it interrupts the running command as usual — so pressing it twice always interrupts. The font size is shared by every terminal and Exec panel and is remembered between restarts. All of it works the same in a pod's Exec panel and in the new node shell.
- **A multi-line paste is previewed before it runs.** Pasting more than one line opens an editable dialog first, because a terminal runs each line as it arrives and a snippet copied out of a wiki may not be what you expected: fix a namespace, drop a line, then press `Enter` to send it. A single line pastes straight through with no dialog. If the clipboard cannot be read programmatically the dialog opens empty, so `Ctrl+V` inside it still works.
- **A find bar in the terminal** (`Ctrl+Shift+F`), with next and previous match navigation and matches highlighted in place.
- **A "+" in the tab bar** that opens a terminal or a blank YAML editor, the same pair the title bar's Open menu offers. It opens into the group whose "+" you clicked, which matters in a split workspace, and the new panel is pinned to the cluster selected in the sidebar's cluster bar and carries that cluster's colour.

### Changed
- **Scrollback raised to 3500 lines.** xterm's default is 1000, which a single `kubectl logs` scrolls past. Rows beyond the limit are dropped from the buffer rather than hidden, so this is also the bound on what "Copy all output" and "Save output to file" can reach — pipe long output to a file if you need all of it.
- **The terminal selection is visible now.** xterm's default is a theme-blind `rgba(255,255,255,.3)` wash that barely registers on these dark backgrounds, which matters once copying is selection-driven. The selection *foreground* is deliberately left alone, so coloured output keeps its colours while selected.

### Fixed
- **Electron's invisible application menu no longer swallows terminal keys.** Electron installs a default application menu when none is set, and matches its role accelerators in the browser process before the keystroke ever reaches the page. The app window is frameless, so that menu was invisible *and* harmful: `Ctrl+C` could not send SIGINT to a shell, `Ctrl+W` closed the window mid-command and `Ctrl+R` reloaded the whole app. It is now removed on Linux and Windows, with `F12` and `Ctrl+Shift+I` re-registered explicitly so devtools survive. macOS keeps its menu, because there it *is* the system menubar and dropping it would take `Cmd+Q`, the app name and native field editing with it.
- **Paste works in an unfocused frameless window.** The renderer's `navigator.clipboard.readText()` goes through Chromium's permission and transient-activation gates and rejects silently under exactly those conditions. The clipboard is now read in the Electron main process, with the web API kept as the fallback for the Wails and browser shells. CLI Mode's paste uses the same path.

### Internal
- The xterm wiring behind the Terminal, pod Exec and Node Shell panels is one shared `ExecTerminal` component, and the interaction layer — selection, clipboard, shortcuts, right-click menu, find — one shared `useTerminalActions` hook, so the three cannot drift apart.
- `startExecSession` now takes the command to run. That single seam is what lets a node shell reuse the pod-exec session registry, stdin pipe and terminal size queue rather than duplicating them.
- `SaveText` on the backend for the terminal's "save output", kept separate from `SaveReport` because that one forces an `.html` extension.
- Terminal font size lives in a persisted Zustand store (`kube-ins-terminal`).
- The documentation site's changelog page now skips the `## [Unreleased]` staging section, which would otherwise take the "Latest" badge and open with an empty body.
- Unit tests cover the terminal action helpers, the search wiring, the tab-bar "+" actions, and the node shell's helper-pod lifecycle — that pod is host root, so "deleted exactly once, on every path" is asserted rather than assumed.

---

## [v0.16.1-beta] - 2026-09-20

A pod-list release. The Pods screen previously reported a pod whose only container was in `CrashLoopBackOff` as **Running**, because it showed the phase and nothing else. It now says what `kubectl` says, adds a warning column that explains *why* a pod is unhealthy, and keeps the row's action buttons on screen when the table is wider than its panel.

### Added
- **A warnings column on the Pods screen.** An amber icon (with a count when there is more than one) marks every pod that is not running healthily, and hovering it lists each reason in full: a pod-level reason from the kubelet or controller (`Evicted`, `NodeLost`, …), a pod that cannot be scheduled, one stuck terminating past its deletion deadline, a container waiting on a fault (`CrashLoopBackOff`, `ImagePullBackOff`, …), a container that exited non-zero, and a container that is running but failing readiness. It also flags **a crash within the last hour even when the container is healthy now**, which is what makes a pod that "works but flaps" visible at all. Readiness gets a 30-second grace period so a warming-up container is not reported as broken. The column sorts by warning count, so the pods that need attention come to the top of the list.
- **A READY column** — ready / total containers, exactly as `kubectl get pods` counts it, coloured green when all are ready, amber when some are, red when none are.
- **A NODE column**, filterable like the others, showing which node a pod landed on and an explicit "not scheduled" dash while it has not.

### Changed
- **Pod status now mirrors `kubectl`'s STATUS column.** The screen showed the pod phase alone, so `CrashLoopBackOff`, `ImagePullBackOff`, `OOMKilled`, `Evicted` and an init container stuck at `Init:0/2` all appeared as `Running` or `Pending`. The most telling container or init-container reason now wins over the phase, the way `kubectl` picks it — including the details: a native sidecar (an init container with `restartPolicy: Always`) that has started no longer counts as blocking initialization, a pod whose job containers have finished while others still serve reads as `Running` rather than `Completed`, and a terminating pod on a lost node reads `Unknown`. The status colour follows the meaning rather than the word: progress states are amber, faults red, clean completions grey.
- **The per-container dots say more.** A container waiting for a normal reason (`ContainerCreating`, `PodInitializing`) is now blue rather than red, one that terminated with an error is red rather than grey, and **a container that has restarted carries an amber corner mark even while it is currently ready**. The tooltip adds ready / not-ready to the state and reason it already showed. Init containers are still squares, regular containers circles.
- **Row actions stay on screen.** A resource table is often wider than the panel it lives in, and the buttons that act on a row were the first thing to scroll out of sight. Each view's action buttons and the ⋮ menu are now merged into **one column frozen to the right edge**, separated by a divider, so they are reachable however far the table is scrolled sideways.

### Fixed
- **A split workspace no longer freezes every panel but one.** Background tabs stop polling (v0.16.0-beta), but the check asked dockview whether a panel was *active* — true for exactly one panel in the whole window. With the workspace split into two or more groups, every visible panel except the one last clicked was treated as backgrounded and quietly stopped refreshing. It now asks whether the panel is *visible*, which is per group, so the foreground tab of each group stays live.
- **Filter dropdowns no longer rewrite the values they show.** A stylesheet rule capitalised the selected entries, so `CrashLoopBackOff` was displayed as `Crashloopbackoff` and `kube-system` as `Kube-System` — values that match nothing the cluster ever reports.

### Internal
- The repository moved to [`opensourcemonkeys/kube-inspector`](https://github.com/opensourcemonkeys/kube-inspector); every link in the README, the documentation site, the issue templates and the security policy follows it.
- Pod status derivation and the warning rules are covered by unit tests.

---

## [v0.16.0-beta] - 2026-08-25

The first beta. Alongside the actions that were missing — describe, scale, rollout restart, port forwarding — this release is mostly about the app telling you the truth: when a call fails it says so instead of showing an empty table, it writes a log file you can attach to a bug report, and the local network surfaces it opens are now authenticated.

### Breaking
- **Apply YAML now applies to the cluster the panel belongs to.** It previously wrote to whichever cluster was globally selected, so applying from a tab pinned to `staging` could land in `prod`. It also no longer shells out to `kubectl` — the manifest is applied through the Kubernetes API with **server-side apply**, which means Apply YAML works on a machine with no `kubectl` installed. (It never could before: the app does not ship `kubectl` and did not declare it as a dependency.)
- **Resource lists now report failures instead of returning an empty list.** An RBAC denial, an unreachable API server and a genuinely empty namespace used to produce the same "No pods found" screen. They are now three different things on screen — see *Added* below. If you script against the app's API surface, the list calls can now reject.
- **Multi-instance discovery requires a shared token.** The instance hub on `localhost:34200` is authenticated, with no unauthenticated fallback. A v0.16 instance and an older one running side by side will not see each other and cannot transfer tabs between themselves; upgrade both.

### Added
- **Describe** — `kubectl describe` output for any object, events included, in a read-only panel next to the list you opened it from. It is rendered in-process with the same describer library `kubectl` uses, so no `kubectl` binary is involved. Refresh keeps your scroll position, and the whole output can be copied in one click. Available from every resource list, and from the CRD explorer and the Security Role Map.
- **Scale** — Deployments, StatefulSets and ReplicaSets. Set the replica count with a slider or an exact number. It uses the `scale` subresource rather than a full object update, so it cannot clobber a concurrent change. The dialog warns you when a HorizontalPodAutoscaler targets the workload (naming it, with its min/max) and when you ask for zero, and lets you proceed in both cases.
- **Rollout restart** — Deployments, StatefulSets and DaemonSets, using the same `kubectl.kubernetes.io/restartedAt` annotation `kubectl rollout restart` writes, so the workload's own update strategy governs how it rolls.
- **Suspend and resume CronJobs** from the row menu.
- **Port forwarding** — pick a target's port **by name** from a dropdown of what it actually declares, accept a suggested free local port, and get a tunnel on `127.0.0.1`. A forward against a Deployment, StatefulSet, ReplicaSet or Service **re-resolves its pod and reconnects**, so it survives a rolling restart; one pinned to a Pod deliberately does not. Tunnels are owned by the process, not by the panel — closing the tab does not stop them. A Port Forwards panel lists every tunnel across all clusters with copy-address, open-in-browser, restart and stop, and a title-bar pill keeps the count visible while the panel is closed.
- **Create a namespace** from the Namespaces screen, with labels.
- **Errors are visible and actionable.** A failed call now shows a banner carrying the API server's own message, with **Retry** and **Copy diagnostics**. When a refresh fails, the rows you were reading stay on screen and are marked stale instead of being blanked. Panels that crash show a card with a copyable diagnostic instead of an empty rectangle.
- **Diagnostics** (Help ▸ Diagnostics) — an Overview tab with environment details and health checks (API reachable, can list pods, metrics-server present — per cluster — plus the log directory, the update manifest and the Trivy database), a Logs tab with search, role filter, follow and a live log-level control, and an Export tab that copies a report, saves a zip, or opens the log folder.
- **Local log files.** Every process — backend, terminal UI and the Electron shell — appends to one daily file in `~/.kube-ins/logs/`, kept for 7 days. Nothing is ever uploaded. Everything the app contributes to a report is redacted first: home paths, cluster names, secrets, base64 blobs and API server addresses.
- **Six languages** — English, Türkçe, Deutsch, Русский, 中文, 日本語 — selectable from **Open ▸ Language**, applied without a restart. Turkish was reviewed by a native speaker; German, Russian, Chinese and Japanese are **machine-translated**, the app says so where you pick the language, and [corrections are welcome](https://kubeinspector.com/contributing/translations/).
- **An update channel selector** (Open ▸ Update channel), a **Check for updates** entry in the Help menu, and an "you are up to date" state — previously the update dialog only existed when there was something to install, which is exactly when you would not need to change channel. Below 1.0 the default channel is **beta**.
- **Failed updates are reported.** When an update is handed to an installer and the app comes back on the old version anyway, the next launch says so rather than silently pretending nothing happened.
- **Every release now publishes a `SHA256SUMS-<version>`** covering all artifacts, in addition to the per-file `.sha256` sidecars, and the GitHub release carries a second independently hosted copy.
- **Missing actions filled in** — delete for ServiceAccounts, Roles, RoleBindings, LimitRanges, Endpoints, IngressClasses, PersistentVolumes and StorageClasses; YAML editing for Jobs, IngressClasses, Endpoints, PersistentVolumes, VolumeClaims and StorageClasses; and the Resource Quotas screen is now backed by its own endpoint instead of one request per namespace.
- **The terminal UI keeps pace.** Describe (`Enter`), scale (`S`), rollout restart (`R`), port forwarding (`F`) with a Port Forwards view (`X` to stop), CronJob pause/unpause and every new delete and edit are all available in `kube-inspector-cli` too.

### Changed
- **The app starts noticeably faster.** The entry bundle went from 6.3 MB to 853 KB (242 KB gzipped): every panel is now loaded on demand, and the Monaco editor — by far the heaviest piece — arrives with the first YAML tab instead of being parsed at every launch.
- **Background tabs stop polling.** A list panel that is not visible no longer refreshes, so ten open tabs no longer mean ten request loops.
- **Themes now reskin everything.** The last 180 hardcoded colours in the UI are gone; charts, graphs and terminals repaint when you switch theme instead of keeping the old palette.
- **`kube-inspector-cli` installs to `/usr/bin`** instead of `/usr/local/bin`. Package managers handle this on upgrade.
- **Desktop icons** are shipped at eight sizes, so the launcher entry looks right at every scale.

### Fixed
- **Sessions no longer leak or cross-talk.** A shell that exited on its own, a pod that died, or a stream that broke used to leave the panel silently unresponsive and the process behind it unreaped. Sessions now clean up after themselves and say when they ended. Reopening a terminal, an exec session, a log stream or an AI chat while the previous one was still closing could also strand the live session or hang the AI tool-approval dialog forever — both are fixed.
- **A freshly opened terminal no longer reports "[shell exited]"** and ignores input.
- **A cluster name can no longer escape `~/.kube-ins/`**, and a failed client construction no longer panics the request.
- **Requests have timeouts**, so an unreachable API server fails instead of hanging a panel.
- **Filter dropdowns and tables stopped churning** — lists whose data had not actually changed were re-rendering every poll, which made multi-select filters rebuild themselves every two seconds.
- **The Windows CLI build never reached the download page** — it was renamed in place and so was never checksummed, never uploaded, and 404'd from a link the site advertised. The CLI `.deb` was also published under the wrong name.

### Security
- **The instance hub is authenticated** — a shared `0600` token plus an origin check that only accepts a request with no `Origin` header, which no browser can produce. Any web page you visited could previously connect to `localhost:34200`, list your instances and inject a panel.
- **The backend's RPC token is injected into the page rather than the URL**, so a cross-origin page cannot read it, and both the HTTP endpoint and the event socket check `Origin`.
- **Port forwards bind `127.0.0.1` exclusively**, enforced in code with no setting to change it.
- **Every update download is verified against its published checksum before it is installed** — on Linux the file is handed to the package manager as root, so this check is not optional.
- **Nothing is collected.** No telemetry, no analytics, no crash reporting; the full list of outbound requests is documented at [kubeinspector.com/privacy](https://kubeinspector.com/privacy/).

### Internal
- **CI now runs on every push and pull request**, not only on a tag: Go build, `vet`, `golangci-lint` and tests; frontend typecheck, lint, locale-parity check, unit tests and build; and a `--strict` docs build. Release tags are filtered to `v*` so an unrelated tag can no longer trigger a full release.
- Every goroutine goes through a panic-recovering helper, and the logging package deliberately avoids `slog.SetDefault` — the global the bundled Trivy library takes over, which had been swallowing every log line in the binary.
- The documentation site gained troubleshooting, FAQ, known-limitations, privacy, support, uninstall, unsigned-builds, describe, port-forwarding, language and translation pages, and the repository gained contributing, security, code-of-conduct, issue-template and Dependabot files.

---

## [v0.15.0-alpha] - 2026-07-26

### Added
- **The CRDs screen is now a CRD explorer** — instead of a flat table that row-expanded, the screen is split in two: a searchable **API group → kind tree** on the left and the selected kind's instances on the right. The tree shows a **live instance count** next to every CRD, and can be narrowed by name, by scope (Namespaced / Cluster), or to **only CRDs that actually have instances**. Counts that cannot be taken — no permission, an unreachable aggregated apiserver — are shown as unknown rather than as zero.
- **Instances are listed with the server's own columns** — the instance table asks the apiserver to render the list the same way `kubectl get` does, so a CRD's `additionalPrinterColumns` (Ready, Phase, Version, whatever the operator defines) appear automatically instead of a generic Name/Namespace/Age. A **wide** toggle reveals the extra columns `kubectl` only prints with `-o wide`. If a server cannot render tables, the panel degrades to the plain Name/Age listing instead of coming up empty.
- **Select and delete several instances at once** — the instance table supports multi-select with a single confirmation dialog; the CRD itself can still be viewed, edited or deleted from the same screen, and double-clicking a row opens its YAML.
- **Filters on many more columns** — Services (Type, Cluster IP, External IP), Endpoints (Addresses, Ports), Ingresses (Hosts, Paths, Address), PersistentVolumes (Access Modes, Reclaim Policy, Volume Mode), PersistentVolumeClaims (Access Modes, Volume), StorageClasses (Provisioner, Reclaim Policy, Binding Mode) and RoleBindings (RoleRef) all gained dropdown filters in the column header.
- **Search inside event messages** — the Events table's Message column now has a free-text filter.

### Fixed
- **Filtering columns that hold more than one value** — columns such as Hosts, Addresses, External IPs or Access Modes never matched anything, because the filter compared the whole list against a single selection. A row now matches when **any** of its values is selected, and the dropdown lists the individual values rather than the joined text.
- **CRD screens no longer stall on their own rate limit** — listing custom resources fans out one request per API group, which ran into the Kubernetes client's default client-side throttle and left the screen waiting for seconds on clusters with many CRDs. The limit is raised for these paths; the cluster's own fairness rules still apply.
- **Existing Events tabs keep their filters** — a tab saved before this release would throw when its Message filter was first touched. Saved filters are now upgraded on load.

---

## [v0.14.0-alpha] - 2026-07-26

### Added
- **In-app updater** — the "Update available" pill in the title bar now opens an updater dialog instead of sending you to the website. It downloads the new version with a progress bar, verifies it against the checksum published alongside the release, installs it, and restarts the app. On Linux the package is installed through the system package manager, so you are asked for your password once; on Windows and macOS the installer handles it. Where an automatic update is not possible the dialog explains why and still offers the downloads page.
- **Cancelable download** — the download step can be stopped and the dialog closed at any point. Once installation has begun it is left to finish, so a package manager transaction is never interrupted half-way.

### Changed
- **Releases now publish a checksum for every artifact** — each deb, rpm, installer and dmg is uploaded alongside a `.sha256` file, which the updater checks before installing anything.

---

## [v0.13.0-alpha] - 2026-07-25

### Added
- **Pod age and last restart** — the Pods screen gained two columns: **Age** (kubectl-style relative time since creation) and **Last Restart** (when a container in the pod last restarted, highlighted when it has). Hovering either shows the exact local timestamp. Last-restart time is read from the container's last termination state, falling back to the current container's start time when the kubelet has already dropped that state. Both columns are also in the CLI's pod list, using the same formatting so the desktop app and terminal UI agree.
- **Middle-click to close a tab** — clicking a workspace tab with the middle mouse button closes it. The close fires on release over the tab, so pressing and dragging away leaves the tab open.

### Fixed
- **Resource tables now follow their panel's height** — table rows stayed pinned to the size a panel had when it first opened, so resizing or maximizing a tab left empty space below the rows. The virtual scroller no longer latches its initial height, and the row count now follows the panel as it resizes.
- **Wheel-scrolling the tab strip** — with many tabs open, scrolling over the tab bar did nothing. The global smooth-scroll behaviour was cancelling dockview's own scrolling mid-flight; the tab strip is now excluded from it and scrolls normally again.

---

## [v0.12.0-alpha] - 2026-07-19

### Added
- **Multi-window panel management** — improved transfer and docking flows so panels can be moved more smoothly between windows and instances.

### Changed
- **Electron dev experience** — refined the Electron development workflow with improved backend/shell integration, RPC handling, and startup behavior for local development.
- **Window/tab UX** — updated the title bar, transfer menu, and dockview tab behavior for better multi-window interactions.
---

## [v0.11.0-alpha] - 2026-07-19

### Breaking
- **macOS is now Apple Silicon only.** The previous universal build supported Intel Macs; this release ships an `arm64` dmg. Intel users should stay on v0.10.0-alpha or use the [CLI](https://kubeinspector.com/cli/), which is still universal.
- **Linux install path changed** — the app now lives in `/opt/kube-inspector` with a `/usr/bin/kube-inspector` symlink, instead of a single binary in `/usr/local/bin`. Package managers handle this on upgrade.

### Changed
- **The desktop app now ships with an embedded Chromium (Electron) instead of the system webview.** On Linux this removes the `libwebkit2gtk` dependency entirely: the packages declare **no dependencies at all**, and a single build now works on every distribution. The previous per-distro packages (`ubuntu-22.04` / `ubuntu-24.04`, `rhel9` / `rhel10`, split only because of the webkit2gtk 4.0-vs-4.1 divide) are replaced by one `linux-amd64` deb and one `linux-x86_64` rpm. Rendering is now identical on Linux, Windows and macOS, and Chrome DevTools is available.
- **Package size** — roughly 180MB (was ~90MB), about 523MB installed. Most of that is the bundled Chromium plus the built-in Trivy vulnerability scanner.

### Added
- **Terminal-only mode is unaffected** — `kube-inspector-cli` continues to ship as a separate, webview-free package with no new dependencies.

### Internal
- The controller layer is now **shell-agnostic**: everything Wails-specific sits behind a `Transport` interface, and a loopback HTTP/WebSocket RPC server exposes the same API to any shell. The Go backend runs as a sidecar process that the shell launches; all Kubernetes work, event streaming and the embedded frontend are unchanged.
- The Wails shell remains available for development (`make dev`, `make build`) but is no longer packaged or released.

---

## [v0.10.0-alpha] - 2026-07-13

### Added
- **Overview screen** — a new default workspace tab gives an at-a-glance summary of the cluster when a panel first opens, sharing the usage helpers (`lib/usage.tsx`) with the Monitoring dashboard.
- **Multi-pod exec** — the Pods screen can now open an exec/shell session across multiple selected pods at once.
- **Pod container status column** — the Pods table now surfaces per-container status, backed by new fields on `PodInfo` and the pod service layer.

### Changed
- **Events & resource list scrolling** — smoother scroll behavior in the Events screen and the shared `ResourceListView`.

### Fixed
- **Build fixes** — resolved build issues.

---

## [v0.9.0-alpha] - 2026-07-12

### Added
- **Custom Resource Definitions (CRDs) screen** — a new workspace view lists the cluster's CRDs and row-expands to each CRD's live instances. Any object (a CRD or a custom-resource instance) can be viewed, edited, deleted, or described generically by (group, resource, namespace, name) through the dynamic client — the same generic path the Security Role Map and TUI describe reuse.
- **Kubernetes YAML IntelliSense** — the YAML editor and Apply-YAML panels now share a Kubernetes-aware completion/validation helper (`k8sYamlIntellisense`) for smarter editing.
- **CLI / TUI additions** — the terminal UI gained CRDs, an apply-YAML (empty editor) window, Resource Quotas, and a Monitoring screen, further closing the gap with the desktop app.

### Changed
- **Resource list filtering** — refined DataTable filter behavior across the shared resource list views.
- **Sidebar cluster-management navigation** — repositioned so the managed-cluster nav sits correctly.

---

## [v0.8.1-alpha] - 2026-07-05

### Changed
- **Unified resource list views** — all ~21 table-based resource screens (pods, deployments, services, configmaps, secrets, RBAC, storage, networking, …) were rebuilt on a shared `ResourceListView` component and `useResourceList` hook. Filtering, polling (paused while a tab is backgrounded), multi-select delete, and toasts now behave identically across every screen, and ~2,600 lines of duplicated table code were removed.
- **Website refresh** — styling and home page refinements on the documentation site.

---

## [v0.8.0-alpha] - 2026-06-28

### Added
- **Inspect window in CLI** — a new inspect/detail view was added to the CLI screen so users can inspect selected resources more conveniently.

### Changed
- **CLI/TUI build size optimization** — the terminal-only build now excludes Trivy and desktop/Wails-specific code paths, resulting in a much smaller standalone binary.
- **Release packaging improvements** — production builds now strip debug symbols and avoid VCS metadata in the binary, which reduces artifact size for distribution.

### Fixed
- **Large standalone CLI binary** — the `kube-inspector-cli` artifact is now built with lighter defaults so it is more practical to ship and install.

---

## [v0.7.0-alpha] - 2026-06-28

### Added
- **Terminal UI (TUI)** — a new `tview`-based terminal interface that mirrors the desktop app (resource menu, tables, cluster add/select/delete, YAML view/edit, delete, pod logs and exec) on a single focused screen. It reuses the same `internal/business` functions as the GUI, so no new service endpoints were added. Ships two ways:
  - **Standalone CLI** — a separate, webview-free `kube-inspector-cli` binary (`cmd/tui`) with its own packages (`make build-tui*`, `make pkg-tui-deb`/`pkg-tui-rpm`). No `libwebkit2gtk` dependency.
  - **CLI Mode in the GUI** — an **Open ▸ CLI Mode** action opens a fullscreen terminal (xterm.js) running the TUI over the dockview/menu (which stay mounted underneath). The GUI re-execs itself with `--tui` in a pty; quitting the TUI restores the desktop UI.
- Cross-platform, k9s-style single-key shortcuts (`/` filter, `r` refresh, `y` yaml, `e` edit, `d` delete, `l` logs, `s` shell, `c` cluster, `?` help) shown as hints in the top bar.

### Changed
- **Release artifact names** — the desktop binary/installers are now published as `kube-inspector-*` (was `kube-ins-*`) and the CLI as `kube-inspector-cli-*`.

---

## [v0.6.4-alpha] - 2026-06-27

### Added
- **Vulnerability detail view** — clicking a CVE in the **Vulnerability Scan** screen now opens a detail panel with the full description, published date, fixed version, and external reference links; the underlying scan model was extended with `description`, `references`, and `publishedDate` (and richer fields for Kubernetes misconfiguration findings).

### Changed
- **Workspace layout** — the standalone cluster bar was removed; cluster selection now lives inside the sidebar and the **sidebar toggle moved into the title bar**, giving a cleaner, more compact top area.

---

## [v0.6.3-alpha] - 2026-06-27

### Added
- **AI Assistant improvements** — Ollama-backed chat experience with model discovery, pull flow, and cluster-aware tool actions.
- **Security scanning enhancements** — expanded Trivy-based image and cluster scan workflow with richer result handling.

### Changed
- **Security UI** — Trivy scanner view and scan result models were refined for clearer vulnerability reporting.
- **App experience** — theme handling, title bar interactions, and related UI polish were improved across the desktop experience.

## [v0.6.2-alpha] - 2026-06-18

### Changed
- **Monitoring** — selectable chart **time window** (5 min – 2 hours) with a time-based axis and easier hover tooltips; an animated **Pods / Workloads** switch; **Take snapshot** now uses a native Save dialog (reliable across Linux/macOS/Windows).

---

## [v0.6.0-alpha] - 2026-06-17

### Added
- **Monitoring dashboard** — new **Monitoring** screen under the Cluster menu with live cluster, node, pod, and workload CPU/memory usage charts, rolling time-series history, and filterable resource tables.
- **Dashboard snapshot export** — save the Monitoring panel as a PNG snapshot for reporting or sharing.
- **Update availability** — title bar now checks for newer releases and displays an update prompt with a download link.

### Changed
- **Cluster metrics collection** — improved monitoring by combining metrics-server data with Kubernetes objects for richer live resource usage reporting.

---

## [v0.5.9-alpha] - 2026-06-15

### Changed
- **Dropped remaining GitHub references** — removed the GitHub Releases / repository links from the README and the installation docs, and pointed the Linux package `homepage` to `https://kubeinspector.com`.

---

## [v0.5.8-alpha] - 2026-06-15

### Added
- **Vulnerability scanning (Trivy)** — a new **Vulnerability Scan** screen under the Security menu that integrates the Trivy library directly. Three tabs: a full-cluster scan (every image running across namespaces), a single-image scan, and per-namespace pod images. Results show a severity summary and a filterable, sortable table of CVEs (linked to cve.org), grouped by image.
- **Release distribution (Cloudflare R2)** — release artifacts are published to an R2 bucket under `/dist`.

### Changed
- **Rebranded to "Kube Inspector"** — all user-facing names (window title, title bar, About dialog, documentation) now read *Kube Inspector*. Internal identifiers (the `kube-ins` module/binary/package names and the `~/.kube-ins` config directory) are unchanged.
- **Cluster manager** — reworked the add/manage cluster modal.
- **Build toolchain** — the Trivy library pulls in `encoding/json/v2`, so the build now sets `GOEXPERIMENT=jsonv2` (exported by the Makefile) and CI builds with Go 1.26.

---

## [v0.5.5-alpha] - 2026-06-14

### Fixed
- **CI / Packaging (Ubuntu 24.04)** — the Ubuntu 24.04 build now passes `WAILS_TAGS=webkit2_41` so Wails compiles against `webkit2gtk-4.1`. Previously the build failed because Ubuntu 24.04 no longer ships `webkit2gtk-4.0`, which Wails links against by default.

---

## [v0.5.4-alpha] - 2026-06-14

### Changed
- **CI / Packaging** — linux artifact build adjusted for latest distributions; artifact filenames now include distro markers.

---

## [v0.5.3-alpha] - 2026-06-14

### Added
- **Security graph** — added a dedicated security graph view to visualize role and policy relationships.
- **Events screen state persistence** — proof-of-concept state storage using Zustand for the events screen.

### Changed
- **Security role mapping improvements** — enhanced role mapping handling for more accurate security rule display.
- **React Flow optimization** — improved React Flow performance and rendering efficiency.

---
## [v0.5.1-alpha] - 2026-06-13

### Fixed
- **CI E2E pipeline** — the frontend is now built before launching `wails dev` so the `//go:embed all:frontend/dist` directive resolves on a clean checkout (`dist/` is gitignored). Previously the dev server failed to compile, never came up, and the readiness check hung.
- E2E readiness check now fails fast and prints the dev log when `wails dev` exits early, instead of waiting out the full timeout.

---

## [v0.5.0-alpha] - 2026-06-13

### Added

#### Config & Security (RBAC)
- **Service Accounts** — DataTable with namespace and secret/token columns; read-only YAML view; new model, service and business layers
- **Roles** — namespaced DataTable with rule summary; YAML view/edit via a dedicated `RoleEditorPanel`
- **Role Bindings** — DataTable showing role reference and subjects; YAML view/edit via `RoleBindingEditorPanel`

#### Multi-Instance Management
- **Instance discovery & panel transfer** over a WebSocket IPC hub (`localhost:34200`); the first kube-ins process becomes the hub server, later processes connect as clients, and the hub auto-reassigns when the server exits
- **Transfer a tab to another instance** — right-click any tab to send the panel to another running instance via `InstancePickerMenu`; `terminal` and `podExec` panels are non-transferable
- Instances are auto-named in connection order ("Instance 1", "Instance 2", …) and shown in the title bar
- New `InstanceContext`, `TabInstanceBridge` and a custom `FloatableTab` tab header

#### Per-tab Cluster Isolation
- Each panel is now pinned to the cluster it was opened with; new `NewK8sClientForCluster` / `NewK8sClientAndConfigForCluster` / `NewMetricsClientForCluster` constructors load the panel's cluster directly, bypassing the global active path
- Panel IDs and tab titles encode the cluster name, so changing the global cluster via the cluster bar no longer affects already-open tabs
- **Cluster bar menu** for per-cluster actions

#### DataTable Filters
- **MultiSelect (dropdown) filters** for string columns (namespace, status, type, …) with `IN` matching and built-in search; numeric columns keep a number input
- **Workload status column** added to workload lists; improved tab insertion order

#### UI
- Switched to **Material Icons** / VSCode icon sets across the app
- Log viewer theming, dropdown theming and oversize hidden-item theme fixes

#### Testing & CI
- **Selenium E2E suite** under `e2e_tests/` (pytest): app smoke flow, navigation across every sidebar item, full YAML CRUD lifecycle, and panel open/load checks (Logs, Exec, Resource Graph); self-contained HTML report with inline failure screenshots; `make test-e2e` target
- **GitHub Actions E2E stages** — on tag, an ephemeral `kind` cluster + `xvfb` + headless Chrome run the suite, and the report is emailed via Gmail SMTP

### Changed
- Controller, business and service layers thread `clusterName` through all resource-fetching functions

### Fixed
- **Apply YAML** now targets the active cluster's kubeconfig (`--kubeconfig`) and surfaces kubectl's error output instead of a bare `exit status 1`

---

## [v0.4.0-alpha] - 2026-05-30

### Added

#### Storage
- **Persistent Volumes** — DataTable showing status, capacity, access modes, reclaim policy, storage class, volume mode and bound claim; read-only YAML view
- **Volume Claims** — DataTable with request/limit columns (instead of generic capacity), status tag, multi-select delete, read-only YAML view
- **Storage Classes** — DataTable with default tag, provisioner, reclaim policy, binding mode; read-only YAML view

#### Networking
- **Ingresses** — DataTable with class, hosts, paths, address and TLS tag; YAML view/edit, delete action
- **Ingress Classes** — cluster-scoped resource; default tag, controller column; read-only YAML view
- **Endpoints** — DataTable with ready/not-ready address counts and port info; read-only YAML view

#### Cluster
- **Events** — DataTable with message truncation (40 chars), warning-only toggle filter, 5 s polling; double-click opens detail modal with full message
- **Limit Ranges** — DataTable with type tags and per-type CPU/memory columns; list button opens full resource table modal; YAML view/edit

#### Pod Exec
- **Exec into pod** — new terminal panel per pod opened via the Exec button in the pod list; uses `kubectl exec`-equivalent SPDY streaming via `k8s.io/client-go/tools/remotecommand`
- Pod list now exposes two action buttons per row: **Logs** (article icon) and **Exec** (terminal icon)
- `containers` field added to `PodInfo` model; exec session defaults to the first container

#### UI
- **Material Icons** (`@mui/icons-material`) added as icon library alongside PrimeIcons; used for pod action buttons
- Menu consolidated to a single source of truth in `menuItems.tsx`; `menu.tsx` no longer duplicates nav item definitions

---

## [v0.3.2-alpha] - 2026-05-30

### Added

#### CI/CD
- **macOS DMG packaging** — new `build/dmg-builder/` node package using `appdmg`; produces `kube-ins-<version>-macos-universal.dmg` under `dist/`
- `build-mac` and `pkg-mac` Makefile targets for local macOS builds and DMG generation
- `build-macos` job added to GitHub Actions pipeline (`macos-latest` runner); runs in parallel with Linux and Windows build jobs
- macOS DMG artifact downloaded and uploaded to GitHub Releases in the release job

---

## [v0.3.1-alpha] - 2026-05-30

### Fixed

#### CI/CD
- Linux package filenames now use `-` instead of `~` as the pre-release separator (`version_schema: none` in nfpm)
- Linux package filenames include platform label: `debian` for `.deb`, `rhel` for `.rpm`
- Windows installer filename includes version and platform: `kube-ins-<version>-windows-amd64.exe`
- NSIS (`makensis`) added to PATH after winget install step to fix "Cannot create installer: makensis not found" error
- GitHub Actions pipeline consolidated: Linux build and packaging merged into a single job

---

## [v0.3.0-alpha] - 2026-05-30

### Added

#### Networking
- **Services** — DataTable with namespace filter, port/type tags, YAML view/edit, delete action

#### UI / UX
- **Onboarding Tour** — step-by-step guided tour on first launch covering key panels and actions
- **About Modal** — app version, build info, and repository link accessible from the cluster bar

#### Editor
- **Kubernetes YAML Schema Validation** — Monaco editor validates YAML against the full Kubernetes API schema; inline errors and autocompletion for all resource types

#### CI/CD
- Linux packages (`.deb` and `.rpm`) built with nfpm and published to GitHub Releases
- Windows NSIS installer built with `wails build -nsis` and published to GitHub Releases
- Makefile build targets: `build-linux`, `build-windows`, `pkg-deb`, `pkg-rpm`, `pkg-all`
- GitHub Actions pipeline split into Build & Package stage and Release stage

### Changed
- Dockview panel drag-and-drop uses a custom drag event for more reliable panel reordering
- Node and ResourceQuota screens refactored: leaner component structure, reduced DOM nesting

### Removed
- AI Assistant panel and all related backend endpoints

---

## [v0.2.0-alpha] - 2026-05-24

### Added

#### Cluster
- **Namespaces** — DataTable with multi-select, bulk delete, status tag, double-click YAML view
- **Resource Quotas** — Hierarchical card layout grouped by namespace; per-quota usage bars (green/amber/red), used/hard values, inline YAML edit per quota; namespace filter
- **Nodes** — Custom card layout per node: CPU & RAM usage charts (Chart.js), cordon / uncordon / drain actions, YAML edit

#### Config & Secrets
- **ConfigMaps** — Key-value editor panel in addition to YAML view/edit
- **Secrets** — Key-value editor panel in addition to YAML view/edit

#### AI
- **AI Assistant** — Chat panel powered by configurable LLM; context-aware cluster queries

#### UI / UX
- Unified toolbar style across all resource screens — consistent `h3` title, padding, and bottom border
- All DataTable screens moved to standalone toolbar div (header extracted from PrimeReact DataTable)

### Changed
- Node screen header cleaned up; redundant "Updates every 3 seconds" annotation removed
- Various SonarQube code-quality and accessibility fixes

---

## [v0.1.0-alpha] - 2026-05-19

### Added

#### Workloads
- **Pods** — list, delete, YAML view, log streaming
- **Deployments** — list, scale, delete, YAML view/edit, log streaming
- **StatefulSets** — list, delete, YAML view/edit, log streaming
- **ReplicaSets** — list, delete, YAML view/edit, log streaming
- **DaemonSets** — list, delete, YAML view/edit, log streaming
- **Jobs** — list, delete, YAML view (read-only), log streaming
- **CronJobs** — list, suspend/resume, delete, YAML view/edit, log streaming

#### Cluster Management
- Multi-cluster support — add, edit, and switch between clusters
- Cluster connection health check (polls every 20 seconds)
- Cluster resource graph visualization (ReactFlow)
- kubeconfig stored per-cluster under `~/.kube-ins/`

#### Networking
- **Network Policies** — list, YAML view, visual policy diagram (ingress/egress rules)

#### Workspace
- **YAML Editor** — apply arbitrary YAML to the active cluster (Monaco editor)
- **Terminal** — integrated kubectl terminal (xterm.js + pty)
- **Log Viewer** — real-time pod log streaming with pod selector for workload-level views

#### UI / UX
- Dockview resizable panel layout — drag, split, and dock panels freely
- PrimeReact Lara Dark theme with monolith overrides
- VSCode-style sharp corners (zero border-radius) on modals, buttons, inputs
- DataTable column resizing with visible resize handles
- Sidebar navigation grouped by resource category
- Dark monolith CSS theme with custom color palette

#### CI/CD
- GitHub Actions multi-platform build matrix (Linux amd64, Windows amd64, macOS universal)
- Automatic GitHub Release creation and artifact upload on tag push
