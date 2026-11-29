import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import Gauge, { cellBounds } from './Gauge';
import { cpuCells, memCells } from '../../lib/usage';

const fills = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLElement>('.gauge__cell')].map((c) => c.style.getPropertyValue('--fill'));

describe('cellBounds', () => {
    it('splits the capacity into cells, the last one partial', () => {
        const b = cellBounds(memCells(30.8 * 1024));
        expect(b).toHaveLength(16);
        expect(b[15][1]).toBe(1);
        expect(b[15][1] - b[15][0]).toBeCloseTo(0.8 / 30.8, 6);
    });

    it('is one cell without a scale', () => {
        expect(cellBounds(undefined)).toEqual([[0, 1]]);
    });
});

describe('Gauge', () => {
    it('draws one cell per core and runs the fill through them', () => {
        // 16 cores at 25%: four full cells, the rest empty.
        const { container } = render(<Gauge label="CPU" value={25} cells={cpuCells(16000)} />);
        const f = fills(container);
        expect(f).toHaveLength(16);
        expect(f.slice(0, 4)).toEqual(['100.00%', '100.00%', '100.00%', '100.00%']);
        expect(f.slice(4).every((x) => x === '0.00%')).toBe(true);
    });

    it('fills part of the cell the reading ends in', () => {
        const { container } = render(<Gauge label="CPU" value={3} cells={cpuCells(16000)} />);
        expect(fills(container)[0]).toBe('48.00%');
    });

    it('is a meter with its value, and names the cell size', () => {
        const { container, getByRole } = render(<Gauge label="CPU" value={47.4} cells={cpuCells(16000)} />);
        expect(getByRole('meter').getAttribute('aria-valuenow')).toBe('47');
        expect(container.querySelector('.gauge__legend')?.textContent).toContain('1 core');
    });

    it('leaves the legend out of a compact row and of a single rail', () => {
        const compact = render(<Gauge compact label="CPU" value={10} cells={cpuCells(16000, 10)} />);
        expect(compact.container.querySelector('.gauge__legend')).toBeNull();
        const rail = render(<Gauge label="CPU" value={10} />);
        expect(rail.container.querySelectorAll('.gauge__cell')).toHaveLength(1);
        expect(rail.container.querySelector('.gauge__legend')).toBeNull();
    });
});
