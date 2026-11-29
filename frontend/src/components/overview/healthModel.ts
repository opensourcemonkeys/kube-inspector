import { models } from '../../../wailsjs/go/models';
import type { TFn } from '../../i18n/useT';
import type { LampTone } from '../shared/StatusLamp';
import type { ViewKey } from '../menu/menuItems';
import { humanAge } from '../../lib/time';

// Pure helpers behind the Overview checklist: tone, verdict and wording. The
// backend sends codes and numbers only; everything a person reads is decided
// here, from the same catalogues the Pods list and the Resource Graph use.

/** A check that could not run (unknown) or has nothing to judge yet (idle) reads as idle. */
export function checkTone(state: string): LampTone {
    switch (state) {
        case 'ok':
        case 'warn':
        case 'err':
            return state;
        default:
            return 'idle';
    }
}

export interface Verdict {
    key: 'attention' | 'unknown' | 'clear';
    count: number;
    tone: LampTone;
}

/** The line above the checklist: what needs attention, else what could not run, else all clear. */
export function verdict(checks: models.ClusterCheck[]): Verdict {
    const bad = checks.filter((c) => c.state === 'warn' || c.state === 'err');
    if (bad.length > 0) {
        return { key: 'attention', count: bad.length, tone: bad.some((c) => c.state === 'err') ? 'err' : 'warn' };
    }
    const unknown = checks.filter((c) => c.state === 'unknown').length;
    if (unknown > 0) return { key: 'unknown', count: unknown, tone: 'idle' };
    return { key: 'clear', count: 0, tone: 'ok' };
}

/** The list each check's "+N more" (and, for events and security, the row itself) opens. */
export const CHECK_VIEW: Record<string, ViewKey> = {
    nodes: 'nodes',
    workloads: 'deployments',
    pods: 'pods',
    jobs: 'jobs',
    pvcs: 'persistentvolumeclaims',
    events: 'events',
    tls: 'secrets',
    security: 'trivy',
};

const DAY_MS = 86_400_000;

/** Whole days from now until an RFC3339 time; negative once it has passed. */
export function daysUntil(iso: string): number {
    return Math.floor((Date.parse(iso) - Date.now()) / DAY_MS);
}

/** One problem in words. Pod, host and claim problems reuse the wording their own screens use. */
export function problemText(t: TFn, p: models.ClusterProblem): string {
    if (p.code.startsWith('pod.')) {
        const c = p.container;
        return `${c ? `[${c}] ` : ''}${t(`resources:pod.warning.${p.code.slice(4)}` as never, { reason: p.reason ?? '' })}`;
    }
    if (p.code.startsWith('host.') || p.code.startsWith('pvc')) {
        return t(`panels:resourceGraph.issue.${p.code}` as never);
    }
    return t(`panels:overview.problem.${p.code}` as never, {
        kind: p.kind,
        count: p.count,
        want: p.want,
        reason: p.reason,
        age: humanAge(p.at),
        days: p.at ? daysUntil(p.at) : 0,
    });
}
