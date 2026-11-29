import { useCallback, useEffect, useRef, useState } from 'react';
import type { DockviewPanelApi } from 'dockview';
import { VscDashboard, VscRefresh } from 'react-icons/vsc';

import {
    GetClusterCounts, GetClusterHealth, GetMetricsSnapshot,
} from '../../../wailsjs/go/controller_app/App';
import { models } from '../../../wailsjs/go/models';
import { useTabContext } from '../../contexts/TabContext';
import { usePanelActive } from '../../lib/usePanelActive';
import { fmtCpu, fmtMem, pct, cpuCells, memCells } from '../../lib/usage';
import { humanAge } from '../../lib/time';
import { errText } from '../../lib/errText';
import ErrorBanner from '../shared/ErrorBanner';
import Gauge from '../shared/Gauge';
import NoMetrics from '../shared/NoMetrics';
import RowAction from '../shared/RowAction';
import { NAV_ITEMS, type ViewKey } from '../menu/menuItems';
import { useT } from '../../i18n/useT';
import ClusterChecklist from './ClusterChecklist';

// The checklist lists every pod, workload and job in the cluster each tick, so
// it runs at half the old 15s pace; nothing on it changes faster than a person
// can act on it.
const POLL_MS = 30000;

// How often "checked 12s ago" is redrawn between ticks.
const AGE_REDRAW_MS = 5000;

// The readouts across the top — each opens its list. Label and icon come from
// the sidebar's own entries (menu/menuItems.tsx), so they are translated and can
// never drift from it.
const READOUTS: { key: keyof Counts; view: ViewKey }[] = [
    { key: 'pods',        view: 'pods' },
    { key: 'deployments', view: 'deployments' },
    { key: 'services',    view: 'services' },
    { key: 'nodes',       view: 'nodes' },
    { key: 'namespaces',  view: 'namespaces' },
];
const navItem = (view: ViewKey) => NAV_ITEMS.find((i) => i.view === view)!;

type Counts = models.ClusterCounts;

export default function OverviewDashboard({ clusterName, api }: { clusterName: string; api?: DockviewPanelApi }) {
    const t = useT();
    const { openTab } = useTabContext();
    const active = usePanelActive(api);

    const [health, setHealth] = useState<models.ClusterHealth | null>(null);
    const [counts, setCounts] = useState<Counts | null>(null);
    const [snap, setSnap] = useState<models.MetricsSnapshot | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [, redraw] = useState(0);

    // A tick on a large or slow cluster can outlast the interval. Starting a
    // second one would stack full cluster listings on top of each other, so a
    // tick that finds one in flight is skipped.
    const inFlight = useRef(false);

    // Only the checklist decides whether the screen is in error: it is what the
    // screen is for. The tiles and the gauges are optional extras — a refused
    // count or a missing metrics-server keeps their last values (or "—") and
    // says nothing. Last good health stays on screen under a stale banner.
    const tick = useCallback(async (force: boolean) => {
        if (inFlight.current) return;
        inFlight.current = true;
        setRefreshing(true);
        try {
            const [h, cnt, s] = await Promise.allSettled([
                GetClusterHealth(clusterName, force),
                GetClusterCounts(clusterName),
                GetMetricsSnapshot(clusterName),
            ]);
            if (h.status === 'fulfilled') {
                setHealth(h.value);
                setError(null);
            } else {
                console.error('Failed to check the cluster:', h.reason);
                setError(errText(h.reason));
            }
            if (cnt.status === 'fulfilled') setCounts(cnt.value);
            if (s.status === 'fulfilled') setSnap(s.value);
        } finally {
            inFlight.current = false;
            setRefreshing(false);
        }
    }, [clusterName]);

    useEffect(() => {
        if (!active) return; // pause polling for a backgrounded tab or a hidden window
        tick(false);
        const poll = window.setInterval(() => tick(false), POLL_MS);
        const age = window.setInterval(() => redraw((n) => n + 1), AGE_REDRAW_MS);
        return () => {
            window.clearInterval(poll);
            window.clearInterval(age);
        };
    }, [active, tick]);

    const openView = (view: ViewKey) =>
        openTab({ view, clusterName, icon: navItem(view).icon });

    const c = snap?.cluster;
    const cpuPct = c ? pct(c.cpuMillis, c.cpuCapMillis) : 0;
    const memPct = c ? pct(c.memMi, c.memCapMi) : 0;
    const tile = (key: keyof Counts) => (counts && counts[key] >= 0 ? counts[key] : '—');

    return (
        <div className="mon-root">
            <div className="mon-header">
                <VscDashboard /> <span>{t('panels:overview.label')}</span>{clusterName && <span className="mon-cluster">{clusterName}</span>}
                <div className="mon-header__actions">
                    {health && <span className="ov-checked">{t('panels:overview.lastChecked', { age: humanAge(health.checkedAt) })}</span>}
                    <RowAction icon={<VscRefresh />} label={t('panels:overview.refresh')} loading={refreshing} onClick={() => tick(true)} />
                </div>
            </div>

            {health !== null && (
                <ErrorBanner message={error} onRetry={() => tick(true)} busy={refreshing} stale context={`Overview (${clusterName})`} />
            )}
            {error && health === null ? (
                <ErrorBanner block message={error} onRetry={() => tick(true)} busy={refreshing} cluster={clusterName} context={`Overview (${clusterName})`} />
            ) : (<>

            {/* One strip of readouts rather than five identical cards: the
                numbers are what matters, side by side, divided like the faces
                of a panel meter. */}
            <div className="ov-readouts">
                {READOUTS.map((r) => (
                    <button key={r.key} type="button" className="ov-readout" onClick={() => openView(r.view)}>
                        <span className="ov-readout__num">{tile(r.key)}</span>
                        <span className="ov-readout__label">{t(navItem(r.view).labelKey)}</span>
                    </button>
                ))}
            </div>

            {health && <ClusterChecklist clusterName={clusterName} checks={health.checks ?? []} />}

            {snap && (<>
                <div className="mon-section-title">{t('panels:overview.clusterCapacity')}</div>
                {!snap.metricsAvailable ? (
                    <NoMetrics />
                ) : (
                    <div className="ov-gauges">
                        <Gauge label={t('panels:overview.clusterCpu')} value={cpuPct}
                            detail={c ? `${fmtCpu(c.cpuMillis)} / ${fmtCpu(c.cpuCapMillis)}` : undefined}
                            cells={c ? cpuCells(c.cpuCapMillis) : undefined} />
                        <Gauge label={t('panels:overview.clusterMemory')} value={memPct}
                            detail={c ? `${fmtMem(c.memMi)} / ${fmtMem(c.memCapMi)}` : undefined}
                            cells={c ? memCells(c.memCapMi) : undefined} />
                    </div>
                )}
            </>)}
            </>)}
        </div>
    );
}
