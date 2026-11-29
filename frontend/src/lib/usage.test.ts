import { describe, it, expect } from 'vitest';
import { cpuCells, memCells } from './usage';

describe('capacity cells', () => {
    it('gives one core per cell while that stays within the limit', () => {
        expect(cpuCells(16000)).toEqual({ share: 1 / 16, size: '1 core' });
    });

    it('steps up the ladder for a bigger node', () => {
        expect(cpuCells(64000)).toEqual({ share: 4 / 64, size: '4 cores' });
    });

    it('uses fewer, larger cells for a compact row', () => {
        expect(cpuCells(16000, 10)).toEqual({ share: 2 / 16, size: '2 cores' });
    });

    // 30.8 GiB in 2 GiB cells: 15 whole cells and a last one 0.4 wide.
    it('lets the last memory cell be a partial one', () => {
        const cells = memCells(30.8 * 1024);
        expect(cells?.size).toBe('2 GiB');
        expect(cells?.share).toBeCloseTo(2 / 30.8, 6);
    });

    it('draws no cells below one unit or without a capacity', () => {
        expect(cpuCells(0)).toBeUndefined();
        expect(cpuCells(500)).toBeUndefined();
        expect(memCells(512)).toBeUndefined();
        expect(memCells(Number.NaN)).toBeUndefined();
    });

    it('caps the cell count at the largest step', () => {
        const cells = cpuCells(10_000_000);
        expect(cells?.size).toBe('128 cores');
    });
});
