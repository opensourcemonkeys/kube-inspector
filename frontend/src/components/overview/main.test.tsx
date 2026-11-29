import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { models } from '../../../wailsjs/go/models';
import OverviewDashboard from './main';

const api = vi.hoisted(() => ({
    GetClusterHealth: vi.fn(),
    GetClusterCounts: vi.fn(),
    GetMetricsSnapshot: vi.fn(),
}));
vi.mock('../../../wailsjs/go/controller_app/App', () => api);
vi.mock('../../contexts/TabContext', () => ({ useTabContext: () => ({ openTab: vi.fn(), openDescribePanel: vi.fn() }) }));
vi.mock('../../lib/usePanelActive', () => ({ usePanelActive: () => true }));

const health = () => models.ClusterHealth.createFrom({
    checkedAt: new Date().toISOString(),
    checks: [{ id: 'nodes', state: 'ok', total: 3, healthy: 3, problems: [], more: 0, errorCode: '', error: '' }],
});
const counts = (c: Partial<models.ClusterCounts> = {}) =>
    models.ClusterCounts.createFrom({ pods: 4, deployments: 1, services: 1, nodes: 3, namespaces: 2, ...c });
const snapshot = () => models.MetricsSnapshot.createFrom({ metricsAvailable: false, cluster: {}, nodes: [], pods: [], workloads: [] });

/** Lets the mount effect's promises settle under fake timers. */
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });

const readout = (label: string) => {
    const el = [...document.querySelectorAll('.ov-readout')].find((b) => b.querySelector('.ov-readout__label')?.textContent === label);
    return el?.querySelector('.ov-readout__num')?.textContent;
};

beforeEach(() => {
    vi.useFakeTimers();
    api.GetClusterHealth.mockReset().mockImplementation(() => Promise.resolve(health()));
    api.GetClusterCounts.mockReset().mockImplementation(() => Promise.resolve(counts()));
    api.GetMetricsSnapshot.mockReset().mockImplementation(() => Promise.resolve(snapshot()));
});
afterEach(() => {
    vi.useRealTimers();
});

describe('OverviewDashboard', () => {
    it('polls health every 30 seconds', async () => {
        render(<OverviewDashboard clusterName="c1" />);
        await flush();
        await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
        expect(api.GetClusterHealth).toHaveBeenCalledTimes(2);
        expect(api.GetClusterHealth).toHaveBeenNthCalledWith(1, 'c1', false);
        expect(api.GetClusterHealth).toHaveBeenNthCalledWith(2, 'c1', false);
    });

    it('does not start a tick while one is in flight', async () => {
        api.GetClusterHealth.mockImplementation(() => new Promise(() => {}));
        render(<OverviewDashboard clusterName="c1" />);
        await flush();
        await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
        expect(api.GetClusterHealth).toHaveBeenCalledTimes(1);
    });

    it('forces the caches on Check now', async () => {
        render(<OverviewDashboard clusterName="c1" />);
        await flush();
        fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
        await flush();
        expect(api.GetClusterHealth).toHaveBeenLastCalledWith('c1', true);
    });

    it('shows a dash for a forbidden tile', async () => {
        api.GetClusterCounts.mockImplementation(() => Promise.resolve(counts({ nodes: -1 })));
        render(<OverviewDashboard clusterName="c1" />);
        await flush();
        expect(readout('Nodes')).toBe('—');
        expect(readout('Pods')).toBe('4');
    });

    it('keeps the checklist when counts fail', async () => {
        api.GetClusterCounts.mockImplementation(() => Promise.reject(new Error('counts exploded')));
        render(<OverviewDashboard clusterName="c1" />);
        await flush();
        expect(screen.getByText('All clear')).toBeTruthy();
        expect(screen.queryByText(/counts exploded/)).toBeNull();
    });

    it('shows the block banner when the health check itself fails first', async () => {
        api.GetClusterHealth.mockImplementation(() => Promise.reject(new Error('check cluster "c1": connection refused')));
        render(<OverviewDashboard clusterName="c1" />);
        await flush();
        expect(screen.getByText(/connection refused/)).toBeTruthy();
        expect(screen.queryByText('All clear')).toBeNull();
    });
});
