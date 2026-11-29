import type { CSSProperties } from 'react';
import { USAGE_ERR, USAGE_WARN, usageTone, type CellScale } from '../../lib/usage';
import { useT } from '../../i18n/useT';

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const pctOf = (n: number) => `${(clamp01(n) * 100).toFixed(2)}%`;

/** `[start, end]` of each cell as fractions of the capacity. */
export function cellBounds(cells?: CellScale): [number, number][] {
    if (!cells || !(cells.share > 0) || cells.share >= 1) return [[0, 1]];
    const n = Math.ceil(1 / cells.share - 1e-9);
    return Array.from({ length: n }, (_, i) => [i * cells.share, Math.min(1, (i + 1) * cells.share)]);
}

/**
 * A usage reading drawn across the capacity it measures: one cell per core or
 * GiB step (`cpuCells` / `memCells`), the fill running through them in the
 * reading's tone. Empty cells past the warn and act thresholds are tinted
 * faintly in those tones, so how close a reading is to trouble shows before
 * it gets there; the title says the same in words.
 *
 * Without `cells` the bar is one continuous rail with the same zones. The
 * number is always printed, so the colour is never the only signal.
 *
 * `compact` drops the head and the legend, for a row of node readings.
 */
export default function Gauge({ value, label, detail, compact, cells }: {
    /** 0–100. */
    value: number;
    label: string;
    /** Absolute figures beside the percentage, e.g. "1.2 cores of 16.00 cores". */
    detail?: string;
    compact?: boolean;
    /** The capacity split into cells; omit while the capacity is unknown. */
    cells?: CellScale;
}) {
    const t = useT();
    const v = Math.max(0, Math.min(100, value));
    const tone = usageTone(v);
    const bounds = cellBounds(cells);
    const legend = cells && bounds.length > 1 ? t('panels:monitoring.cellLegend', { size: cells.size }) : null;
    const zones = t('panels:monitoring.gaugeZones', { warn: USAGE_WARN, err: USAGE_ERR });
    return (
        <div
            className={`gauge gauge--${tone}${compact ? ' gauge--compact' : ''}`}
            role="meter"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(v)}
            aria-valuetext={detail ? `${Math.round(v)}%, ${detail}` : `${Math.round(v)}%`}
        >
            {compact ? (
                <span className="gauge__label">{label}</span>
            ) : (
                <div className="gauge__head">
                    <span className="gauge__label">{label}</span>
                    <span className="gauge__value">{Math.round(v)}%</span>
                    {detail && <span className="gauge__detail">{detail}</span>}
                </div>
            )}
            <div className="gauge__scale" title={legend ? `${legend} · ${zones}` : zones}>
                {bounds.map(([start, end], i) => {
                    const w = end - start;
                    const style = {
                        flexGrow: w,
                        '--fill': pctOf((v / 100 - start) / w),
                        '--w': pctOf((USAGE_WARN / 100 - start) / w),
                        '--e': pctOf((USAGE_ERR / 100 - start) / w),
                    } as CSSProperties;
                    return (
                        <span key={i} className="gauge__cell" style={style}>
                            <span className="gauge__fill" />
                        </span>
                    );
                })}
            </div>
            {compact ? (
                <span className="gauge__value">{Math.round(v)}%</span>
            ) : legend && (
                <div className="gauge__legend">
                    <span className="gauge__legend-cell" aria-hidden="true" />
                    {legend}
                </div>
            )}
        </div>
    );
}
