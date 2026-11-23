import { describe, expect, it, vi } from 'vitest';
import { falsePriceJumps } from './price-jump';

const gate = (prices: Record<string, number>) => vi.fn(async () => new Map(Object.entries(prices)));
const cate = { symbol: 'CATE', previous: 0.041, next: 204.47 };

describe('falsePriceJumps', () => {
  it('drops a jump when Gate still shows the old price', async () => {
    expect(await falsePriceJumps([cate], gate({ CATEUSDT: 0.04 }))).toEqual(new Set([cate]));
  });

  it('drops a false crash as well', async () => {
    const crash = { symbol: 'MET', previous: 0.28, next: 0.0001 };
    expect((await falsePriceJumps([crash], gate({ METUSDT: 0.28 }))).size).toBe(1);
  });

  it('keeps a real move that Gate confirms, which also repairs a stuck bad price', async () => {
    const repair = { symbol: 'CATE', previous: 204.47, next: 0.041 };
    expect((await falsePriceJumps([repair], gate({ CATEUSDT: 0.04 }))).size).toBe(0);
  });

  it('without a Gate opinion drops an extreme rise the 24h change does not explain', async () => {
    const mu = { symbol: 'MU', previous: 628.88, next: 23_600_290, change24h: 6 };
    expect(await falsePriceJumps([mu], gate({}))).toEqual(new Set([mu]));
    expect((await falsePriceJumps([cate], gate({ CATEUSDT: 7 }))).size).toBe(1);
    expect((await falsePriceJumps([cate], vi.fn().mockRejectedValue(new Error('down')))).size).toBe(1);
  });

  it('without a Gate opinion keeps a rise backed by the 24h change, smaller rises and any fall', async () => {
    const pump = { symbol: 'PUMP', previous: 0.01, next: 0.2, change24h: 1500 };
    const rise = { symbol: 'RISE', previous: 1, next: 5, change24h: 0 };
    const fall = { symbol: 'MU', previous: 23_600_290, next: 628.88, change24h: 6 };
    expect((await falsePriceJumps([pump, rise, fall], gate({}))).size).toBe(0);
  });

  it('does not ask Gate about ordinary moves, first prices or odd symbols', async () => {
    const tickers = gate({});
    await falsePriceJumps(
      [
        { symbol: 'ETH', previous: 2000, next: 2500 },
        { symbol: 'NEW', previous: 0, next: 5 },
        { symbol: '$W/IF', previous: 1, next: 50 },
      ],
      tickers,
    );
    expect(tickers).not.toHaveBeenCalled();
  });
});
