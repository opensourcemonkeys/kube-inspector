import { describe, it, expect } from 'vitest';
import { createRef } from 'react';
import { act, render } from '@testing-library/react';
import { Toast, withIcon } from './Toast';
import { TONE_ICON } from './StatusLamp';

describe('withIcon', () => {
    it('gives each severity its tone icon', () => {
        const pick = (severity: 'success' | 'info' | 'warn' | 'error') =>
            (withIcon({ severity }) as { icon: { type: unknown } }).icon.type;
        expect(pick('success')).toBe(TONE_ICON.ok);
        expect(pick('info')).toBe(TONE_ICON.info);
        expect(pick('warn')).toBe(TONE_ICON.warn);
        expect(pick('error')).toBe(TONE_ICON.err);
    });

    it('keeps an icon the caller chose', () => {
        const own = <span />;
        expect((withIcon({ severity: 'error', icon: own }) as { icon: unknown }).icon).toBe(own);
    });

    it('handles an array of messages', () => {
        const out = withIcon([{ severity: 'success' }, { severity: 'error' }]) as { icon: { type: unknown } }[];
        expect(out.map((m) => m.icon.type)).toEqual([TONE_ICON.ok, TONE_ICON.err]);
    });

    // Toast.remove matches by a deep compare, so the same severity must
    // always get the same element.
    it('adds the same element every time', () => {
        const a = withIcon({ severity: 'warn' }) as { icon: unknown };
        const b = withIcon({ severity: 'warn' }) as { icon: unknown };
        expect(a.icon).toBe(b.icon);
    });
});

describe('Toast', () => {
    it('shows a message with its state icon', () => {
        const ref = createRef<Toast>();
        render(<Toast ref={ref} />);
        act(() => ref.current?.show({ severity: 'error', summary: 'Delete failed', life: 60000 }));
        const el = ref.current?.getElement();
        const icon = (el ?? document.body).querySelector('.p-toast-message-error .p-toast-message-icon');
        expect(icon?.tagName.toLowerCase()).toBe('svg');
    });
});
