import { describe, it, expect } from 'vitest';
import i18n from 'i18next';
import { models } from '../../../wailsjs/go/models';
import type { TFn } from '../../i18n/useT';
import { checkTone, verdict, problemText } from './healthModel';

const t = i18n.t.bind(i18n) as unknown as TFn;
const check = (state: string) => models.ClusterCheck.createFrom({ id: state, state, problems: [] });
const problem = (p: Partial<models.ClusterProblem>) => models.ClusterProblem.createFrom({ severity: 'warn', ...p });

describe('checkTone', () => {
    it('maps a check that could not run to the idle tone', () => {
        expect(checkTone('ok')).toBe('ok');
        expect(checkTone('warn')).toBe('warn');
        expect(checkTone('err')).toBe('err');
        expect(checkTone('unknown')).toBe('idle');
        expect(checkTone('idle')).toBe('idle');
    });
});

describe('verdict', () => {
    it('counts the checks that need attention first', () => {
        expect(verdict([check('ok'), check('warn'), check('unknown')])).toEqual({ key: 'attention', count: 1, tone: 'warn' });
        expect(verdict([check('err'), check('warn')])).toEqual({ key: 'attention', count: 2, tone: 'err' });
    });
    it('then the checks that could not run', () => {
        expect(verdict([check('ok'), check('unknown')])).toEqual({ key: 'unknown', count: 1, tone: 'idle' });
    });
    it('is all clear otherwise, idle checks included', () => {
        expect(verdict([check('ok'), check('idle')])).toEqual({ key: 'clear', count: 0, tone: 'ok' });
    });
});

describe('problemText', () => {
    it('reuses the Pods list wording for pod problems', () => {
        expect(problemText(t, problem({ code: 'pod.waiting', container: 'app', reason: 'CrashLoopBackOff' })))
            .toBe('[app] Waiting: CrashLoopBackOff');
    });
    it('reuses the Resource Graph wording for hosts and claims', () => {
        expect(problemText(t, problem({ code: 'host.cordoned' }))).toBe('Cordoned');
        expect(problemText(t, problem({ code: 'pvcPending' }))).toBe('Claim pending');
    });
    it('words the overview-only problems', () => {
        expect(problemText(t, problem({ code: 'workload.unavailable', kind: 'Deployment', count: 2, want: 3 })))
            .toBe('Deployment · 2/3 ready');
        expect(problemText(t, problem({ code: 'event.warning', kind: 'Pod', reason: 'FailedScheduling', count: 11 })))
            .toBe('Pod · FailedScheduling ×11');
        const inNineDays = new Date(Date.now() + 9 * 86_400_000 + 3_600_000).toISOString();
        expect(problemText(t, problem({ code: 'cert.expiring', at: inNineDays }))).toBe('Expires in 9 days');
    });
});
