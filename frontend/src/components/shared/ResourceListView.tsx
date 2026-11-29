import React, { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DockviewPanelApi } from 'dockview';
import { VscClearAll, VscTrash, VscClose, VscExpandAll, VscCollapseAll } from 'react-icons/vsc';
import { DataTable, DataTableExpandedRows, DataTableFilterMeta, DataTableProps, DataTableRowToggleEvent } from 'primereact/datatable';
import { Column } from 'primereact/column';
import { Button } from 'primereact/button';
import { Dialog } from 'primereact/dialog';
import { Toast } from 'primereact/toast';
import { Menu } from 'primereact/menu';
import type { MenuItem } from 'primereact/menuitem';
import { VscInfo, VscArrowSwap, VscKebabVertical, VscHistory, VscHubot } from 'react-icons/vsc';
import { useResourceList, ResourceRow, type DeleteFlags } from '../../lib/useResourceList';
import { useT } from '../../i18n/useT';
import { useTabContext } from '../../contexts/TabContext';
import { useToolboxStatus, useToolboxStatusStore } from '../../stores/toolboxStatusStore';
import { historyUnavailable } from '../toolbox/history/HistoryButton';
import { useAskAi } from '../ai/useAskAi';
import ErrorBanner from './ErrorBanner';
import { ListSkeleton } from './PanelSkeleton';
import { ROW_HEIGHT } from '../../lib/tableMetrics';
import PortForwardDialog, { type ForwardableKind } from './PortForwardDialog';
import { useWorkloadActions, type WorkloadActionSpec } from './WorkloadActions';
import { ACTION_COLUMN_PROPS } from './actionColumn';
import { TOAST_LIFE } from '../../lib/toast';

// The delete dialog's blast-radius summary. Lazy: it brings the resource
// graph's code, which a list never needs until someone deletes from it.
const DeleteImpactSummary = lazy(() => import('../clusterresource/DeleteImpactSummary'));

type CellRenderer = (row: any, options: any) => React.ReactNode;

/** One view-declared action column, reduced to what the merged column needs. */
interface ActionCell {
    body: CellRenderer | React.ReactNode;
    widthRem: number;
}

// PrimeReact cell padding is 12px per side (theme-monolith.css). Each view's
// action-column width already includes it, so merging N columns into one cell
// must count it once, not N times.
const CELL_PADDING_REM = 1.5;
const KEBAB_WIDTH_REM = 2.5;

const remOf = (style: React.CSSProperties | undefined): number => {
    const raw = style?.width ?? style?.minWidth;
    const m = typeof raw === 'string' ? /^([\d.]+)rem$/.exec(raw) : null;
    return m ? parseFloat(m[1]) : 3; // a one-button column, padding included
};

// Action columns (the control-button column) are declared with an empty
// header and carry no `field`.
const isActionColumn = (node: React.ReactNode) => {
    if (!React.isValidElement(node)) return false;
    const p = node.props as { header?: React.ReactNode; field?: string; selectionMode?: string };
    return (p.header === '' || p.header == null) && !p.field && !p.selectionMode;
};

// PrimeReact's DataTable finds its columns via React.Children.toArray(children),
// which flattens arrays but NOT Fragments. The `columns` render-prop returns a
// single <>…</> Fragment, so we must unwrap it into a keyed array here — otherwise
// the data columns are invisible and the table renders empty.
//
// The view's own action columns (logs, exec, …) are pulled *out* of the data
// columns so the caller can merge them with the built-in ⋮ menu into one
// right-frozen column: a sticky column has to be a single column, or the two
// halves of a row's actions would pin at different offsets and scroll apart.
function splitColumns(node: React.ReactNode): { data: React.ReactNode[]; actions: ActionCell[] } {
    const unwrapped =
        React.isValidElement(node) && node.type === React.Fragment
            ? (node as React.ReactElement<{ children?: React.ReactNode }>).props.children
            : node;
    const data: React.ReactNode[] = [];
    const actions: ActionCell[] = [];
    React.Children.toArray(unwrapped).forEach((child) => {
        if (isActionColumn(child)) {
            const p = (child as React.ReactElement<{ body?: CellRenderer; style?: React.CSSProperties }>).props;
            if (p.body) actions.push({ body: p.body, widthRem: remOf(p.style) });
        } else {
            data.push(child);
        }
    });
    return { data, actions };
}

// The action column has a fixed width and must not be user-resizable. In
// PrimeReact's default "fit" resize mode it is the last column (no resizer of
// its own), but dragging the column *before* it steals width from it — so the
// left neighbour is tagged too and both resize handles are hidden via theme CSS.
function tagLastForActions(data: React.ReactNode[]): React.ReactNode[] {
    const last = data.length - 1;
    return data.map((child, i) => {
        if (i !== last || !React.isValidElement(child)) return child;
        const props = child.props as { headerClassName?: string };
        return React.cloneElement(child as React.ReactElement<any>, {
            headerClassName: [props.headerClassName, 'ktable-actions-col'].filter(Boolean).join(' '),
        });
    });
}

// The delete dialog names this many objects, then counts the rest: a
// select-all on a 300-pod namespace made a dialog taller than the window.
const DELETE_LIST_MAX = 8;

// Whether any column filter holds a value. Compared by value rather than
// against `defaultFilters`, because DataTable hands back filter objects that
// are structurally different from the defaults while meaning the same thing.
const hasFilterValue = (filters: DataTableFilterMeta): boolean =>
    Object.values(filters).some((f) => {
        const metas = (f as { constraints?: { value: unknown }[] }).constraints ?? [f as { value: unknown }];
        return metas.some(({ value }) => value != null && value !== '' && !(Array.isArray(value) && value.length === 0));
    });
// Elements inside a row whose clicks belong to themselves, not to `onRowClick`.
const ROW_CONTROLS = 'button, a, input, .p-checkbox, .p-row-toggler';

export interface ColumnsContext<T extends ResourceRow> {
    items: T[];
    /**
     * Unique IN-filter options ({label,value}) for a given row field.
     * Array-valued fields are flattened (pair them with `ARRAY_IN`).
     */
    buildInOptions: (field: keyof T) => { label: string; value: string }[];
    /**
     * Refetches the list. Row actions that mutate the object (scale, restart,
     * suspend) call this so the change shows immediately instead of waiting out
     * the poll interval.
     */
    reload: () => Promise<void>;
    /** The list's own toast, so row actions report success/failure in the same place deletes do. */
    toastRef: React.RefObject<Toast>;
}

export interface ResourceListViewProps<T extends ResourceRow> {
    title: string;
    clusterName: string;
    api?: DockviewPanelApi;
    fetcher: (clusterName: string) => Promise<any[]>;
    createFrom: (raw: any) => T;
    /** When provided, enables multi-select + Delete Selected + confirmation dialog. */
    deleter?: (clusterName: string, name: string, namespace: string, flags: DeleteFlags) => Promise<void>;
    /** Singular label for delete UI, e.g. "pod". */
    deleteLabel?: string;
    /**
     * Switches shown in the delete dialog below the list of targets. The
     * values arrive at `deleter` as its fourth argument and are reset to
     * `{}` (all off) each time the dialog opens.
     */
    deleteFlagsEditor?: (flags: DeleteFlags, setFlags: (flags: DeleteFlags) => void, disabled: boolean) => React.ReactNode;
    /**
     * The kind as the resource graph names it ("Deployment", "PersistentVolumeClaim").
     * Set for kinds the graph draws: the delete dialog then shows what else is
     * removed or breaks if the selected rows go.
     */
    impactKind?: string;
    /**
     * DataTable row key. Defaults to the `__rowKey` (`namespace/name`) that
     * `useResourceList` stamps on every row, which is unique because a panel
     * lists exactly one kind. Only override it for a view whose rows are *not*
     * `namespace/name`-unique.
     */
    dataKey?: string;
    /**
     * Plural resource name (e.g. "pods"). When set, a Describe button column is
     * appended automatically — one prop instead of a hand-written button in
     * every view. The strings match the sidebar/TUI view keys and are resolved
     * to a GroupKind server-side by the REST mapper.
     */
    describeResource?: string;
    /**
     * Enables the port-forward button in the same trailing column, for kinds a
     * tunnel can be opened against. `kind` is the backend's lowercase singular
     * vocabulary.
     */
    portForward?: { kind: ForwardableKind };
    /**
     * Per-row mutating workload actions (scale / rollout restart / cronjob
     * suspend). Returns the spec for a row, or undefined for a row that offers
     * none. Their entries join Describe and Port forward in the same ⋮ menu,
     * and their dialogs are mounted once for the whole list — see
     * `useWorkloadActions`.
     */
    workloadActions?: (row: T) => WorkloadActionSpec | undefined;
    defaultFilters: DataTableFilterMeta;
    pollInterval?: number;
    emptyMessage: string;
    onRowDoubleClick?: (row: T) => void;
    /**
     * Extra toolbar content, rendered left of Delete Selected. Receives `reload`
     * so a create action can refresh immediately instead of waiting out a poll,
     * and the list's own toast to report it in.
     */
    toolbarExtra?: (ctx: { reload: () => Promise<void>; toastRef: React.RefObject<Toast> }) => React.ReactNode;
    /** Returns the <Column> elements for this resource (excluding the selection column). */
    columns: (ctx: ColumnsContext<T>) => React.ReactNode;
    /**
     * Enables PrimeReact row expansion: a leading toggler column, `template`
     * rendered under an expanded row, and Expand all / Collapse all in the
     * toolbar. Rows a `canExpand` rejects get no toggler. Turning this on
     * also turns the virtual scroller off — it lays rows out at a fixed
     * `itemSize`, which an expanded row of arbitrary height breaks — so keep
     * it to lists that stay short.
     */
    rowExpansion?: {
        template: (row: T) => React.ReactNode;
        canExpand?: (row: T) => boolean;
    };
    /**
     * Single click on a row (pods open their detail panel with it). Setting it
     * switches selection to checkbox-only, so a click opens without also
     * ticking the row for deletion.
     */
    onRowClick?: (row: T) => void;
    /** `dataKey` value of the row to highlight, e.g. the one a detail panel shows. */
    activeRowKey?: string;
}

export default function ResourceListView<T extends ResourceRow>(props: ResourceListViewProps<T>) {
    const t = useT();
    const {
        title,
        clusterName,
        api,
        fetcher,
        createFrom,
        deleter,
        deleteLabel = 'resource',
        deleteFlagsEditor,
        impactKind,
        dataKey = '__rowKey',
        describeResource,
        portForward,
        workloadActions,
        defaultFilters,
        pollInterval,
        emptyMessage,
        onRowDoubleClick,
        onRowClick,
        activeRowKey,
        toolbarExtra,
        columns,
        rowExpansion,
    } = props;

    const {
        items,
        error,
        loading,
        refreshing,
        selected,
        setSelected,
        filters,
        setFilters,
        deleting,
        deleteDialogVisible,
        deleteFlags,
        setDeleteFlags,
        openDeleteDialog,
        closeDeleteDialog,
        handleDeleteSelected,
        reload,
        toastRef,
        buildInOptions,
    } = useResourceList<T>({
        clusterName,
        fetcher,
        createFrom,
        deleter,
        deleteLabel,
        defaultFilters,
        pollInterval,
        api,
    });

    const deletable = !!deleter;
    const { openDescribePanel, openObjectHistory } = useTabContext();
    const toolboxStatus = useToolboxStatus(clusterName);
    const ensureToolboxStatus = useToolboxStatusStore((st) => st.ensure);
    // One shared, cached check per cluster, so the History item in the row
    // menu already knows whether toolbox answers when the menu opens.
    useEffect(() => { if (describeResource) ensureToolboxStatus(clusterName); }, [describeResource, clusterName, ensureToolboxStatus]);
    const filtersActive = useMemo(() => hasFilterValue(filters), [filters]);
    // How many rows survive the filters, for the toolbar count. DataTable
    // reports it through onValueChange; null until it has.
    const [shownCount, setShownCount] = useState<number | null>(null);

    // Rows that were not there on the previous poll get a one-shot highlight,
    // so a new pod is noticed without anyone diffing the list by eye. New rows
    // only: pods change CPU and memory on every poll, and flashing changed
    // rows would light up the whole list every two seconds. The first load
    // and a cluster switch establish the baseline instead of flashing it.
    const seenRef = useRef<{ cluster: string; keys: Set<string> } | null>(null);
    const [freshKeys, setFreshKeys] = useState<Set<string>>(() => new Set());
    useEffect(() => {
        if (loading) return;
        const keys = items.map((r) => String((r as Record<string, unknown>)[dataKey]));
        const seen = seenRef.current;
        if (!seen || seen.cluster !== clusterName) {
            seenRef.current = { cluster: clusterName, keys: new Set(keys) };
            return;
        }
        const added = keys.filter((k) => !seen.keys.has(k));
        seen.keys = new Set(keys);
        if (added.length === 0) return;
        setFreshKeys(new Set(added));
        const id = window.setTimeout(() => setFreshKeys(new Set()), 700);
        return () => window.clearTimeout(id);
    }, [items, loading, clusterName, dataKey]);

    // Keyed by `dataKey`, not by row object: a poll replaces every row object,
    // and the object form of `expandedRows` is what keeps an expanded row open
    // across it.
    const [expandedRows, setExpandedRows] = useState<DataTableExpandedRows>({});
    const canExpand = (row: T) => rowExpansion?.canExpand?.(row) ?? true;
    const expandAll = () => {
        const next: DataTableExpandedRows = {};
        for (const row of items) {
            if (canExpand(row)) next[String((row as Record<string, unknown>)[dataKey])] = true;
        }
        setExpandedRows(next);
    };
    // Spread for the same discriminated-union reason as `selectionProps` below.
    const expansionProps: Partial<DataTableProps<T[]>> = rowExpansion
        ? {
              expandedRows,
              onRowToggle: (e: DataTableRowToggleEvent) => setExpandedRows(e.data as DataTableExpandedRows),
              rowExpansionTemplate: (row: T) => rowExpansion.template(row),
          }
        : { virtualScrollerOptions: { itemSize: ROW_HEIGHT } };

    // Every built-in row action lives in one ⋮ (kebab) popup menu instead of a
    // row of icon buttons. A list has ~8 columns of real data in a panel that is
    // often only half the window wide, so up to five always-visible action
    // buttons were the widest thing on the row that carried no information.
    //
    // It shares one right-frozen column with the view's own action buttons
    // (see `splitColumns`), so a row's actions stay on screen however far the
    // table is scrolled sideways.
    //
    // One Menu for the whole list, not one per row: the body renderer runs for
    // every visible row, so a per-row Menu (and, before this, a per-row set of
    // WorkloadActions dialogs) multiplied by the virtual scroller's row count.
    // The ⋮ button fills the model for its own row on click — the same pattern
    // the pod list's exec container picker uses.
    const [pfRow, setPfRow] = useState<{ name: string; namespace: string } | null>(null);
    const rowMenuRef = useRef<Menu>(null);
    const [rowMenuItems, setRowMenuItems] = useState<MenuItem[]>([]);
    // Which row the open menu belongs to. `toggle()` is wrong here: the button
    // stops propagation (so a click on it never reaches the row underneath),
    // which also keeps it from reaching PrimeReact's document-level
    // close-on-outside-click listener — so clicking a *second* row's ⋮ while the
    // menu is open would close it instead of re-opening it there.
    const openRowRef = useRef<string | null>(null);
    const { menuItems: workloadMenuItems, dialogs: workloadDialogs } = useWorkloadActions({
        clusterName,
        reload,
        toastRef,
    });

    const askAi = useAskAi();

    const buildRowMenu = (row: T): MenuItem[] => {
        const items: MenuItem[] = [];
        if (describeResource) {
            items.push({
                label: t('action.describe'),
                icon: <VscInfo size={13} />,
                command: () =>
                    openDescribePanel({
                        clusterName,
                        resource: describeResource,
                        name: row.name,
                        namespace: row.namespace ?? '',
                        referencePanel: `${describeResource}:${clusterName}`,
                    }),
            });
        }
        if (describeResource) {
            // Held off where toolbox cannot answer; while the check is still
            // running it stays on and the panel itself says what is wrong.
            const reason = historyUnavailable(t, toolboxStatus);
            items.push({
                label: t('panels:objectHistory.open'),
                icon: <VscHistory size={13} />,
                disabled: !!reason,
                template: reason ? (_item, options) => <div title={reason}>{options.element}</div> : undefined,
                command: () =>
                    openObjectHistory({
                        clusterName,
                        resource: describeResource,
                        name: row.name,
                        namespace: row.namespace ?? '',
                        referencePanel: `${describeResource}:${clusterName}`,
                    }),
            });
        }
        if (describeResource) {
            // The object rides along as a chip; the prompt waits in the
            // cluster's assistant for the user to read and send.
            items.push({
                label: t('panels:ai.ask.label'),
                icon: <VscHubot size={13} />,
                command: () => askAi(clusterName, t('panels:ai.ask.object'), [
                    { resource: describeResource, namespace: row.namespace ?? '', name: row.name },
                ]),
            });
        }
        if (portForward) {
            items.push({
                label: t('action.portForward'),
                icon: <VscArrowSwap size={13} />,
                command: () => setPfRow({ name: row.name, namespace: row.namespace ?? '' }),
            });
        }
        const workload = workloadMenuItems({ name: row.name, namespace: row.namespace ?? '' }, workloadActions?.(row));
        // The separator only earns its line when both groups are present:
        // above it, actions that read the object; below it, actions that change it.
        if (items.length > 0 && workload.length > 0) items.push({ separator: true });
        return [...items, ...workload];
    };

    const hasRowMenu = !!describeResource || !!portForward || !!workloadActions;
    const renderKebab = (row: T) => {
        // A row whose capabilities add up to nothing gets no button at
        // all, rather than one that opens an empty menu.
        const items = buildRowMenu(row);
        if (items.length === 0) return null;
        const key = `${row.namespace ?? ''}/${row.name}`;
        return (
            <Button
                icon={<VscKebabVertical size={16} />}
                text
                size="small"
                severity="secondary"
                aria-label={t('action.more')}
                title={t('action.more')}
                aria-haspopup
                onClick={(e) => {
                    e.stopPropagation();
                    setRowMenuItems(items);
                    if (openRowRef.current === key) {
                        rowMenuRef.current?.hide(e);
                        openRowRef.current = null;
                    } else {
                        openRowRef.current = key;
                        rowMenuRef.current?.show(e);
                    }
                }}
            />
        );
    };

    const { data: dataColumns, actions: viewActions } = splitColumns(columns({ items, buildInOptions, reload, toastRef }));
    const hasActions = viewActions.length > 0 || hasRowMenu;
    let actionsWidth = 0;
    if (hasActions) {
        const widths = [...viewActions.map((a) => a.widthRem), ...(hasRowMenu ? [KEBAB_WIDTH_REM + CELL_PADDING_REM] : [])];
        actionsWidth = widths.reduce((sum, w) => sum + w, 0) - CELL_PADDING_REM * (widths.length - 1);
    }
    const actionsColumn = hasActions ? (
        <Column
            key="__actions"
            header=""
            {...ACTION_COLUMN_PROPS}
            headerStyle={{ width: `${actionsWidth}rem` }}
            style={{ width: `${actionsWidth}rem`, minWidth: `${actionsWidth}rem`, maxWidth: `${actionsWidth}rem` }}
            body={(row: T, options: any) => (
                <div className="ktable-actions">
                    {viewActions.map((a, i) => (
                        <React.Fragment key={i}>{typeof a.body === 'function' ? (a.body as CellRenderer)(row, options) : a.body}</React.Fragment>
                    ))}
                    {hasRowMenu && renderKebab(row)}
                </div>
            )}
        />
    ) : null;

    // PrimeReact's VirtualScroller derives its visible row count from the viewport
    // height captured at init() time. With scrollHeight="flex" that height is
    // purely CSS-flex-derived and the scroller only re-measures on a *window*
    // resize whose pixel height actually differs (virtualscroller.js onResize:
    // `isDiffHeight = height !== defaultHeight`). Inside a Dockview panel the flex
    // height is stable after the first paint, so when the panel is wide the
    // scroller measures once (often before data arrives) and never re-renders —
    // the table stays empty until the window is resized. Feeding an *explicit*
    // measured pixel scrollHeight instead makes every height change re-run the
    // scroller's init() (useUpdateEffect on props.scrollHeight), and ResizeObserver
    // — unlike window.resize — also fires on Dockview splitter drags / tab show.
    const tableWrapRef = useRef<HTMLDivElement>(null);
    const [scrollHeight, setScrollHeight] = useState<string>('flex');
    useLayoutEffect(() => {
        const el = tableWrapRef.current;
        if (!el) return;
        let last = -1;
        const apply = (height: number) => {
            // Ignore 0 (tab backgrounded/hidden) so we keep the last good height.
            if (height === 0 || height === last) return;
            last = height;
            setScrollHeight(`${height}px`);
        };
        // Measured synchronously in a *layout* effect, before the browser paints.
        // `observe()` delivers its first callback a frame later, which was late
        // enough for the table to paint at the 'flex' height and then be torn down
        // by the `key` below — the visible flicker on a panel's first load. The
        // wrapper is rendered unconditionally (the first-load spinner sits *inside*
        // it) precisely so this can run while the first fetch is still in flight,
        // leaving the table nothing to re-measure by the time it mounts.
        apply(Math.round(el.clientHeight));
        const observer = new ResizeObserver((entries) => {
            apply(Math.round(entries[0]?.contentRect.height ?? 0));
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    // PrimeReact's DataTable selection props are a discriminated union; spreading a
    // conditionally-typed object keeps TS from trying to resolve `selectionMode` as
    // `'multiple' | undefined` (which fails overload resolution).
    const selectionProps: any = deletable
        ? {
              selectionMode: onRowClick ? 'checkbox' : 'multiple',
              selection: selected,
              onSelectionChange: (e: any) => setSelected(Array.isArray(e.value) ? e.value : []),
          }
        : {};

    const deleteDialogFooter = (
        <div className="dlg-actions">
            <Button label={t('action.cancel')} icon={<VscClose size={16} />} text onClick={closeDeleteDialog} disabled={deleting} />
            <Button label={t('action.delete')} icon={<VscTrash size={16} />} severity="danger" onClick={handleDeleteSelected} loading={deleting} />
        </div>
    );

    return (
        <div className="rlv-root">
            <Toast ref={toastRef} position="bottom-right" />

            {/* Appended to <body>: the panel root and the table wrapper are both
                overflow:hidden, so an inline popup would be clipped by the row it
                belongs to. */}
            <Menu
                model={rowMenuItems}
                popup
                ref={rowMenuRef}
                className="row-actions-menu"
                appendTo={document.body}
                onHide={() => {
                    openRowRef.current = null;
                }}
            />

            <div className="rlv-toolbar">
                {/* `title` so the ellipsis (theme-monolith.css) never hides the
                    panel's identity: German and Russian list titles run 20-35%
                    longer than the English these widths were chosen for. */}
                <h3 className="rlv-toolbar__title" title={title}>{title}</h3>
                {!loading && !(error && items.length === 0) && (
                    <span className="rlv-toolbar__count">
                        {filtersActive && shownCount !== null && shownCount !== items.length
                            ? t('resources:list.filteredCount', { shown: shownCount, total: items.length })
                            : items.length}
                    </span>
                )}
                <div className="rlv-toolbar__actions">
                    {toolbarExtra?.({ reload, toastRef })}
                    {rowExpansion && (
                        <>
                            <Button
                                icon={<VscExpandAll size={16} />}
                                text
                                severity="secondary"
                                aria-label={t('action.expandAll')}
                                onClick={expandAll}
                                tooltip={t('action.expandAll')}
                                tooltipOptions={{ position: 'left' }}
                            />
                            <Button
                                icon={<VscCollapseAll size={16} />}
                                text
                                severity="secondary"
                                aria-label={t('action.collapseAll')}
                                onClick={() => setExpandedRows({})}
                                tooltip={t('action.collapseAll')}
                                tooltipOptions={{ position: 'left' }}
                            />
                        </>
                    )}
                    <Button
                        icon={<VscClearAll size={16} />}
                        text
                        severity="secondary"
                        aria-label={t('action.clearFilters')}
                        onClick={() => setFilters(defaultFilters)}
                        disabled={!filtersActive}
                        tooltip={t('action.clearFilters')}
                        tooltipOptions={{ position: 'left', showOnDisabled: false }}
                    />
                    {/* Only once something is selected, and saying how much: a
                        disabled red key on every list was a permanent alarm
                        about nothing. */}
                    {deletable && selected.length > 0 && (
                        <Button
                            className="rlv-delete"
                            label={t('action.deleteCount', { count: selected.length })}
                            icon={<VscTrash size={15} />}
                            severity="danger"
                            onClick={openDeleteDialog}
                            disabled={deleting}
                        />
                    )}
                </div>
            </div>

            {/* Three distinct outcomes, deliberately not collapsed into one
                "nothing here" state (beta-plan S8): still loading, failed, or
                genuinely empty. `error` with rows behind it means stale, not gone. */}
            {items.length > 0 && (
                <ErrorBanner
                    message={error}
                    onRetry={reload}
                    busy={refreshing}
                    stale
                    context={`${title} (${clusterName})`}
                />
            )}

            {/* The wrapper is never conditional: it is what the layout effect above
                measures, and it has to exist (and have its final height) while the
                first fetch is still running so the table can mount already knowing
                its height. Only its *contents* swap from spinner to table. */}
            <div ref={tableWrapRef} className="ktable-fill">
                {loading ? (
                    <ListSkeleton />
                ) : error && items.length === 0 ? (
                    <ErrorBanner
                        block
                        message={error}
                        onRetry={reload}
                        busy={refreshing}
                        cluster={clusterName}
                        context={`${title} (${clusterName})`}
                    />
                ) : (
                <DataTable
                    // The virtual scroller captures its viewport height once at init time.
                    // When a panel is auto-opened during app launch, that init can run before
                    // the flex layout has a real height (scrollHeight still "flex"), so rows
                    // render into the DOM but are clipped/hidden and never recover. Remounting
                    // once a measured pixel height is available forces a fresh init with the
                    // correct height, after which normal value updates render rows. (Manually
                    // opened panels already mount into a settled layout, so they never hit this.)
                    // This flips exactly once, and because the wrapper is measured in a
                    // layout effect it flips *before* the table has ever painted, so the
                    // remount is invisible. Never key this to the live height: that would
                    // remount on every resize, and PrimeReact's VirtualScroller already
                    // re-runs init() when its scrollHeight prop changes (useUpdateEffect on
                    // [itemSize, scrollHeight, scrollWidth]) — no remount needed for that.
                    key={scrollHeight === 'flex' ? 'measuring' : 'measured'}
                    value={items}
                    dataKey={dataKey}
                    {...selectionProps}
                    {...expansionProps}
                    onRowDoubleClick={onRowDoubleClick ? (e: any) => onRowDoubleClick(e.data as T) : undefined}
                    // A click on a control inside the row (Logs, the ⋮ menu, the checkbox)
                    // is that control's, not a request to open the row.
                    onRowClick={onRowClick ? (e: any) => {
                        if ((e.originalEvent?.target as HTMLElement | null)?.closest(ROW_CONTROLS)) return;
                        onRowClick(e.data as T);
                    } : undefined}
                    rowClassName={(row: T) => {
                        const key = String((row as Record<string, unknown>)[dataKey]);
                        return { 'rlv-row--active': key === activeRowKey, 'rlv-row--new': freshKeys.has(key) };
                    }}
                    filters={filters}
                    onFilter={(e) => setFilters(e.filters)}
                    onValueChange={(rows) => setShownCount(rows.length)}
                    filterDisplay="row"
                    resizableColumns
                    scrollable
                    scrollHeight={scrollHeight}
                    // Empty because of the filters is a different situation from
                    // empty because there are none, and it comes with its way out.
                    emptyMessage={
                        filtersActive ? (
                            <div className="rlv-empty">
                                <span>{t('resources:list.noMatch')}</span>
                                <Button text size="small" label={t('action.clearFilters')} icon={<VscClearAll size={14} />} onClick={() => setFilters(defaultFilters)} />
                            </div>
                        ) : (
                            <div className="rlv-empty"><span>{emptyMessage}</span></div>
                        )
                    }
                >
                    {rowExpansion && (
                        <Column expander={canExpand} headerStyle={{ width: '3rem' }} style={{ minWidth: '3rem', maxWidth: '3rem' }} />
                    )}
                    {deletable && (
                        <Column selectionMode="multiple" headerStyle={{ width: '3rem' }} style={{ minWidth: '3rem', maxWidth: '3rem' }} />
                    )}
                    {hasActions ? tagLastForActions(dataColumns) : dataColumns}
                    {actionsColumn}
                </DataTable>
                )}
            </div>

            {deletable && (
                <Dialog
                    // `deleteLabel` is a Kubernetes kind noun ("pod", "network
                    // policy") and stays English in every locale — see
                    // locales/GLOSSARY.md. Only the frame around it is translated.
                    header={t('resources:delete.header', { kind: deleteLabel.charAt(0).toUpperCase() + deleteLabel.slice(1) })}
                    visible={deleteDialogVisible}
                    className={impactKind ? 'rlv-delete-dialog rlv-delete-dialog--impact' : 'rlv-delete-dialog'}
                    modal
                    footer={deleteDialogFooter}
                    onHide={closeDeleteDialog}
                >
                    <p className="rlv-delete-dialog__body">{t('resources:delete.body', { label: deleteLabel })}</p>
                    <ul className="rlv-delete-dialog__list">
                        {selected.slice(0, DELETE_LIST_MAX).map((row) => (
                            <li key={`${row.namespace ?? ''}-${row.name}`}>{row.namespace ? `${row.namespace}/` : ''}{row.name}</li>
                        ))}
                    </ul>
                    {selected.length > DELETE_LIST_MAX && (
                        <p className="rlv-delete-dialog__more">{t('resources:delete.more', { count: selected.length - DELETE_LIST_MAX })}</p>
                    )}
                    {deleteFlagsEditor?.(deleteFlags, setDeleteFlags, deleting)}
                    {impactKind && deleteDialogVisible && selected.length > 0 && (
                        // A summary that cannot load leaves the dialog as it was:
                        // it never holds up the delete.
                        <Suspense fallback={null}>
                            <DeleteImpactSummary clusterName={clusterName} kind={impactKind} targets={selected} />
                        </Suspense>
                    )}
                </Dialog>
            )}

            {workloadDialogs}

            {portForward && pfRow && (
                <PortForwardDialog
                    visible
                    clusterName={clusterName}
                    kind={portForward.kind}
                    name={pfRow.name}
                    namespace={pfRow.namespace}
                    onHide={() => setPfRow(null)}
                    onStarted={(info) =>
                        toastRef.current?.show({
                            severity: 'success',
                            summary: t('panels:portForward.startedSummary'),
                            detail: `${info.address}:${info.local_port} → ${pfRow.name}:${info.remote_port}`,
                            life: TOAST_LIFE.success,
                        })
                    }
                />
            )}
        </div>
    );
}
