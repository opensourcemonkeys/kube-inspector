import { themeColor, type ThemeVar } from './themeColors';

// Shared resource-usage formatting + the small usage bar, used by the Monitoring
// dashboard (components/monitoring/main.tsx), the Overview dashboard
// (components/overview/main.tsx), the Nodes list and resource quotas. Kept here
// so all of them render usage identically.

// ── formatting ──────────────────────────────────────────────────────
export const fmtCpu = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(2)} cores` : `${m} m`);
export const fmtMem = (mi: number) => (mi >= 1024 ? `${(mi / 1024).toFixed(1)} GiB` : `${mi} MiB`);
export const pct = (used: number, cap: number) => (cap > 0 ? Math.min((used / cap) * 100, 100) : 0);

/** Usage thresholds: under 60% fine, under 80% watch, above that act. */
export const USAGE_WARN = 60;
export const USAGE_ERR = 80;

/**
 * The usage tone, for CSS: `gauge--ok`, `mon-bar--warn`, … Preferred over
 * a resolved colour wherever the element is HTML, because a class follows a
 * theme switch without the component re-rendering.
 */
export const usageTone = (p: number): 'ok' | 'warn' | 'err' =>
    p < USAGE_WARN ? 'ok' : p < USAGE_ERR ? 'warn' : 'err';

/**
 * The same tone as a concrete colour, for the places CSS cannot reach (a
 * canvas). Resolved at call time, not at module load, because a module-level
 * constant would capture whichever theme was active when the chunk loaded.
 */
export const getUsageColor = (p: number) => themeColor(`--${usageTone(p)}` as ThemeVar);

// ── capacity cells ──────────────────────────────────────────────────
// A usage gauge is split into the capacity it measures: one cell per core (or
// per 2, 4, … cores) and per GiB step, so a 2-core node and a 64-core node do
// not draw the same bar. The step is the first on the ladder that keeps the
// count at or under `max` — 20 for a full gauge, fewer for a compact row.

export interface CellScale {
    /** One cell's size as a fraction of the capacity, 0–1. */
    share: number;
    /** What one cell holds, e.g. "2 GiB". */
    size: string;
}

const CORE_STEPS = [1, 2, 4, 8, 16, 32, 64, 128];
const GIB_STEPS = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];

function cellScale(cap: number, steps: number[], max: number, label: (step: number) => string): CellScale | undefined {
    if (!(cap >= steps[0])) return undefined;
    const step = steps.find((s) => cap / s <= max) ?? steps[steps.length - 1];
    return { share: Math.min(1, step / cap), size: label(step) };
}

/** Cells for a CPU capacity in millicores; undefined below one core. */
export const cpuCells = (capMillis: number, max = 20) =>
    cellScale(capMillis / 1000, CORE_STEPS, max, (n) => `${n} ${n === 1 ? 'core' : 'cores'}`);

/** Cells for a memory capacity in MiB; undefined below one GiB. */
export const memCells = (capMi: number, max = 20) =>
    cellScale(capMi / 1024, GIB_STEPS, max, (n) => `${n} GiB`);

// ── small reusable bits ─────────────────────────────────────────────
/** A thin usage rail: the fill in the reading's tone, the rest a light step of it. */
export function CssBar({ p }: { p: number }) {
    return <div className={`mon-bar mon-bar--${usageTone(p)}`}><div className="mon-bar__fill" style={{ width: `${p}%` }} /></div>;
}
