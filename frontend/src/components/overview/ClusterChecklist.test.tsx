import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { models } from '../../../wailsjs/go/models';
import ClusterChecklist from './ClusterChecklist';

const tabs = vi.hoisted(() => ({ openDescribePanel: vi.fn(), openTab: vi.fn() }));
vi.mock('../../contexts/TabContext', () => ({ useTabContext: () => tabs }));

const check = (c: Partial<models.ClusterCheck>) =>
    models.ClusterCheck.createFrom({ state: 'ok', total: 0, healthy: 0, problems: [], more: 0, errorCode: '', error: '', ...c });
const problem = (p: Partial<models.ClusterProblem>) =>
    models.ClusterProblem.createFrom({ severity: 'warn', namespace: '', container: '', reason: '', message: '', count: 0, want: 0, at: '', ...p });

const head = (label: RegExp) => screen.getByRole('button', { name: label });

beforeEach(() => {
    tabs.openDescribePanel.mockReset();
    tabs.openTab.mockReset();
});

describe('ClusterChecklist', () => {
    it('collapses a passing check', () => {
        render(<ClusterChecklist clusterName="c1" checks={[check({ id: 'nodes', total: 3, healthy: 3 })]} />);
        expect(screen.getByText('3/3 Ready')).toBeTruthy();
        expect(head(/Nodes/).getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByRole('button', { name: 'Describe' })).toBeNull();
        expect(screen.getByText('All clear')).toBeTruthy();
    });

    it('opens a failing check and describes its problem', () => {
        const frontend = problem({ severity: 'err', code: 'workload.unavailable', kind: 'Deployment', namespace: 'web', name: 'frontend', count: 2, want: 3 });
        render(<ClusterChecklist clusterName="c1" checks={[
            check({ id: 'nodes', total: 3, healthy: 3 }),
            check({ id: 'workloads', state: 'err', total: 38, healthy: 37, problems: [frontend] }),
        ]} />);
        expect(head(/Workloads/).getAttribute('aria-expanded')).toBe('true');
        expect(screen.getByText('web/frontend')).toBeTruthy();
        expect(screen.getByText('Deployment · 2/3 ready')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Describe' }));
        expect(tabs.openDescribePanel).toHaveBeenCalledWith({
            clusterName: 'c1', resource: 'deployments', namespace: 'web', name: 'frontend', referencePanel: 'overview:c1',
        });
    });

    it('shows a cluster-scoped name without a slash', () => {
        render(<ClusterChecklist clusterName="c1" checks={[check({
            id: 'nodes', state: 'warn', total: 3, healthy: 3,
            problems: [problem({ code: 'host.cordoned', kind: 'Node', name: 'worker-2' })],
        })]} />);
        expect(screen.getByText('worker-2')).toBeTruthy();
        expect(screen.queryByText('/worker-2')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Describe' }));
        expect(tabs.openDescribePanel).toHaveBeenCalledWith(expect.objectContaining({ resource: 'nodes', namespace: '', name: 'worker-2' }));
    });

    it('says why a check could not run', () => {
        render(<ClusterChecklist clusterName="c1" checks={[check({ id: 'tls', state: 'unknown', errorCode: 'forbidden', error: 'secrets is forbidden' })]} />);
        expect(screen.getByText('No permission')).toBeTruthy();
        expect(screen.getByText('1 check could not run')).toBeTruthy();
    });

    it('opens the list for the rest', () => {
        render(<ClusterChecklist clusterName="c1" checks={[check({
            id: 'pods', state: 'err', total: 142, healthy: 114, more: 27,
            problems: [problem({ severity: 'err', code: 'pod.waiting', kind: 'Pod', namespace: 'web', name: 'api-1', container: 'app', reason: 'CrashLoopBackOff' })],
        })]} />);
        fireEvent.click(screen.getByRole('button', { name: '+27 more' }));
        expect(tabs.openTab).toHaveBeenCalledWith(expect.objectContaining({ view: 'pods', clusterName: 'c1' }));
    });

    it('describes the object a warning event is about', () => {
        render(<ClusterChecklist clusterName="c1" checks={[check({
            id: 'events', state: 'warn', total: 1,
            problems: [problem({ code: 'event.warning', kind: 'Pod', namespace: 'web', name: 'api-1', reason: 'BackOff', count: 4 })],
        })]} />);
        const row = screen.getByText('web/api-1').closest('li')!;
        fireEvent.click(within(row).getByRole('button', { name: 'Describe' }));
        expect(tabs.openDescribePanel).toHaveBeenCalledWith(expect.objectContaining({ resource: 'pods', name: 'api-1' }));
    });

    it('offers the list even when nothing is beyond the cap', () => {
        render(<ClusterChecklist clusterName="c1" checks={[check({
            id: 'events', state: 'warn', total: 1,
            problems: [problem({ code: 'event.warning', kind: 'Pod', namespace: 'web', name: 'api-1', reason: 'BackOff', count: 4 })],
        })]} />);
        fireEvent.click(screen.getByRole('button', { name: 'Open list' }));
        expect(tabs.openTab).toHaveBeenCalledWith(expect.objectContaining({ view: 'events', clusterName: 'c1' }));
    });

    it('opens the scanner from the security row', () => {
        render(<ClusterChecklist clusterName="c1" checks={[check({ id: 'security', state: 'idle' })]} />);
        expect(screen.getByText('Not scanned yet')).toBeTruthy();
        fireEvent.click(head(/Security scan/));
        expect(tabs.openTab).toHaveBeenCalledWith(expect.objectContaining({ view: 'trivy', clusterName: 'c1' }));
    });

    it('remembers a collapsed check across new data', () => {
        const failing = (name: string) => [check({
            id: 'jobs', state: 'err', total: 1,
            problems: [problem({ severity: 'err', code: 'job.failed', kind: 'Job', namespace: 'batch', name })],
        })];
        const { rerender } = render(<ClusterChecklist clusterName="c1" checks={failing('a')} />);
        fireEvent.click(head(/Jobs/));
        expect(head(/Jobs/).getAttribute('aria-expanded')).toBe('false');
        rerender(<ClusterChecklist clusterName="c1" checks={failing('b')} />);
        expect(head(/Jobs/).getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByText('batch/b')).toBeNull();
    });

    it('counts the checks that need attention', () => {
        render(<ClusterChecklist clusterName="c1" checks={[
            check({ id: 'nodes', state: 'warn', total: 1, healthy: 1, problems: [problem({ code: 'host.cordoned', kind: 'Node', name: 'n' })] }),
            check({ id: 'pvcs', state: 'err', total: 1, problems: [problem({ severity: 'err', code: 'pvcLost', kind: 'PersistentVolumeClaim', namespace: 'd', name: 'p' })] }),
        ]} />);
        expect(screen.getByText('2 checks need attention')).toBeTruthy();
    });
});
