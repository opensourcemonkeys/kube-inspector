import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import StatusLamp, { toneFor, type LampTone } from './StatusLamp';

describe('StatusLamp', () => {
    it('maps every Tag severity the list helpers return to a tone', () => {
        expect(toneFor('success')).toBe('ok');
        expect(toneFor('warning')).toBe('warn');
        expect(toneFor('danger')).toBe('err');
        expect(toneFor('info')).toBe('info');
        expect(toneFor('secondary')).toBe('idle');
        expect(toneFor(undefined)).toBe('idle');
    });

    // The state must be readable without the lamp's color or icon — the text
    // is what a screen reader announces, and the icon is hidden from it.
    it('renders the label as text and hides the mark from assistive tech', () => {
        const { container } = render(<StatusLamp label="CrashLoopBackOff" severity="danger" />);
        expect(screen.getByText('CrashLoopBackOff')).toBeTruthy();
        expect(container.querySelector('.lamp--err')).toBeTruthy();
        const mark = container.querySelector('.lamp__mark');
        expect(mark?.tagName.toLowerCase()).toBe('svg');
        expect(mark?.getAttribute('aria-hidden')).toBe('true');
    });

    // Colour is never the only signal: each tone has a glyph of its own.
    it('draws a different icon for every tone', () => {
        const tones: LampTone[] = ['ok', 'warn', 'err', 'info', 'idle'];
        const shapes = tones.map((tone) => {
            const { container } = render(<StatusLamp label={tone} tone={tone} />);
            return container.querySelector('.lamp__mark')?.innerHTML;
        });
        expect(shapes.every(Boolean)).toBe(true);
        expect(new Set(shapes).size).toBe(tones.length);
    });

    it('lets an explicit tone override the severity', () => {
        const { container } = render(<StatusLamp label="Ready" severity="danger" tone="ok" />);
        expect(container.querySelector('.lamp--ok')).toBeTruthy();
    });
});
