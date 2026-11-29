import type { YamlPanelDef } from '../contexts/TabContext';

// Kinds an object reference can point at, mapped to the YAML panel kind and the
// plural that is both the sidebar view key (titling a YAML tab) and the resource
// the Describe panel resolves through the REST mapper. A kind missing here (a
// custom resource, say) has no panel to open and is shown as plain text.
//
// Shared by the pod detail's references and the Overview checklist's problem
// rows, so both open the same panel for the same kind.
export const KIND_TARGETS: Record<string, { yaml: YamlPanelDef['resourceKind']; view: string }> = {
    Pod:                   { yaml: 'pod',                   view: 'pods' },
    ConfigMap:             { yaml: 'configmap',             view: 'configmaps' },
    Secret:                { yaml: 'secret',                view: 'secrets' },
    PersistentVolumeClaim: { yaml: 'persistentvolumeclaim', view: 'persistentvolumeclaims' },
    ServiceAccount:        { yaml: 'serviceaccount',        view: 'serviceaccounts' },
    Node:                  { yaml: 'node',                  view: 'nodes' },
    Service:               { yaml: 'service',               view: 'services' },
    ReplicaSet:            { yaml: 'replicaset',            view: 'replicasets' },
    Deployment:            { yaml: 'deployment',            view: 'deployments' },
    StatefulSet:           { yaml: 'statefulset',           view: 'statefulsets' },
    DaemonSet:             { yaml: 'daemonset',             view: 'daemonsets' },
    Job:                   { yaml: 'job',                   view: 'jobs' },
    CronJob:               { yaml: 'cronjob',               view: 'cronjobs' },
};
