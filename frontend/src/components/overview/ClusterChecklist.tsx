import { useState } from 'react';
import { VscChevronDown, VscChevronRight, VscInfo, VscLinkExternal } from 'react-icons/vsc';
import { models } from '../../../wailsjs/go/models';
import { useTabContext } from '../../contexts/TabContext';
import { useT, type TFn } from '../../i18n/useT';
import { KIND_TARGETS } from '../../lib/kindTargets';
import { humanAge } from '../../lib/time';
import StatusLamp from '../shared/StatusLamp';
import RowAction from '../shared/RowAction';
import { NAV_ITEMS, type ViewKey } from '../menu/menuItems';
import { CHECK_VIEW, checkTone, problemText, verdict } from './healthModel';

// The Overview checklist: one row per check, shown whether or not it found
// anything, so a healthy cluster reads as a list of passed checks. A failing
// check opens by default; the person's own open/closed choice is kept per check
// id, so a 30s refresh never undoes it.

function summary(t: TFn, c: models.ClusterCheck): string {
    if (c.state === 'unknown') {
        return c.errorCode === 'forbidden'
            ? t('panels:overview.state.forbidden')
            : t('panels:overview.state.failed', { error: c.error });
    }
    const problems = (c.problems?.length ?? 0) + (c.more ?? 0);
    const k = (key: string, opts: Record<string, unknown> = {}) => t(`panels:overview.check.${c.id}.${key}` as never, opts);
    switch (c.id) {
        case 'pods':
            return problems > 0 ? k('problems', { problems, healthy: c.healthy }) : k('summary', { healthy: c.healthy });
        case 'jobs':
        case 'events':
            return problems > 0 ? k('problems', { count: problems }) : k('summary');
        case 'tls': {
            if (c.total === 0) return k('none');
            const base = k('summary', { count: c.total });
            return c.nearestDays != null ? k('nearest', { summary: base, days: c.nearestDays }) : base;
        }
        case 'security':
            return c.state === 'idle' && !c.scannedAt
                ? k('never')
                : k('summary', { critical: c.critical, high: c.high, age: humanAge(c.scannedAt) });
        default:
            return k('summary', { healthy: c.healthy, total: c.total });
    }
}

const nameOf = (p: models.ClusterProblem) => (p.namespace ? `${p.namespace}/${p.name}` : p.name);

export default function ClusterChecklist({ clusterName, checks }: { clusterName: string; checks: models.ClusterCheck[] }) {
    const t = useT();
    const { openDescribePanel, openTab } = useTabContext();
    const [open, setOpen] = useState<Record<string, boolean>>({});

    const openView = (view: ViewKey) =>
        openTab({ view, clusterName, icon: NAV_ITEMS.find((i) => i.view === view)?.icon });

    const v = verdict(checks);
    const verdictText = v.key === 'clear'
        ? t('panels:overview.verdict.clear')
        : t(`panels:overview.verdict.${v.key}` as never, { count: v.count });

    return (
        <div className="ov-checks">
            <div className="ov-verdict"><StatusLamp label={verdictText} tone={v.tone} /></div>
            <ul className="ov-check-list">
                {checks.map((c) => {
                    const label = t(`panels:overview.check.${c.id}.label` as never);
                    const problems = c.problems ?? [];
                    const expandable = problems.length > 0;
                    const isOpen = expandable && (open[c.id] ?? (c.state === 'warn' || c.state === 'err'));
                    // A check with problems opens into them; one without has
                    // nothing to open, so its row goes to the check's list.
                    const onHead = () => {
                        if (expandable) setOpen((o) => ({ ...o, [c.id]: !isOpen }));
                        else openView(CHECK_VIEW[c.id]);
                    };
                    const text = summary(t, c);
                    return (
                        <li key={c.id} className="ov-check">
                            <button type="button" className="ov-check__head" onClick={onHead}
                                aria-expanded={expandable ? isOpen : undefined}>
                                <StatusLamp label={c.state} tone={checkTone(c.state)} markOnly />
                                <span className="ov-check__label">{label}</span>
                                <span className="ov-check__summary" title={text}>{text}</span>
                                <span className="ov-check__chev" aria-hidden>
                                    {!expandable ? <VscLinkExternal /> : isOpen ? <VscChevronDown /> : <VscChevronRight />}
                                </span>
                            </button>
                            {isOpen && (
                                <ul className="ov-problems">
                                    {problems.map((p, i) => {
                                        const target = KIND_TARGETS[p.kind];
                                        return (
                                            <li key={`${p.kind}/${p.namespace}/${p.name}/${i}`} className="ov-problem">
                                                <StatusLamp label={p.severity} tone={checkTone(p.severity)} markOnly />
                                                <span className="ov-problem__name cell-mono" title={nameOf(p)}>{nameOf(p)}</span>
                                                <span className="ov-problem__text" title={p.message || undefined}>{problemText(t, p)}</span>
                                                {target && (
                                                    <RowAction icon={<VscInfo />} label={t('action.describe')}
                                                        onClick={() => openDescribePanel({
                                                            clusterName, resource: target.view, namespace: p.namespace, name: p.name,
                                                            referencePanel: `overview:${clusterName}`,
                                                        })} />
                                                )}
                                            </li>
                                        );
                                    })}
                                    <li className="ov-problem ov-problem--more">
                                        <button type="button" className="ov-problem__more" onClick={() => openView(CHECK_VIEW[c.id])}>
                                            {c.more > 0 ? t('panels:overview.more', { count: c.more }) : t('panels:overview.openList')}
                                        </button>
                                    </li>
                                </ul>
                            )}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
