import { describe, expect, it } from "vitest";
import { cleanSeries, downsample, stepThreshold, summarize, type Point } from "./series";

const M = 60_000;
/** Points every 5 minutes from a list of values. */
const series = (values: number[], failed: number[] = []) =>
  values.map((v, i): Point => ({ t: i * 5 * M, v, ok: !failed.includes(i) }));

describe("cleanSeries", () => {
  it("keeps an ordinary series as it is", () => {
    const values = [1000, 1003, 998, 1010, 1004];
    const { points, fixed } = cleanSeries(series(values));
    expect(points.map((p) => p.v)).toEqual(values);
    expect(fixed).toBe(0);
  });

  it("replaces a failed read between good ones", () => {
    const { points, fixed } = cleanSeries(series([12_000, 12_010, 11_500, 12_030], [2]));
    expect(points[2]!.v).toBe(12_020);
    expect(fixed).toBe(1);
  });

  it("removes a wallet-to-exchange transfer counted twice until the wallet synced", () => {
    // $196 shows up on the exchange first, the wallet drops 30 minutes later.
    const values = [12_100, 12_105, 12_301, 12_299, 12_305, 12_303, 12_300, 12_302, 12_108, 12_110];
    const { points, fixed } = cleanSeries(series(values));
    expect(fixed).toBe(1);
    expect(Math.max(...points.map((p) => p.v))).toBeLessThan(12_115);
  });

  it("keeps a real step (money from outside, a market move)", () => {
    const values = [12_000, 12_002, 12_500, 12_505, 12_498, 12_510, 12_503];
    expect(cleanSeries(series(values)).points.map((p) => p.v)).toEqual(values);
  });

  it("waits longer for the other side when the jump matches a known transfer", () => {
    const plateau = Array.from({ length: 30 }, () => 12_300);
    const values = [12_100, ...plateau, 12_100];
    expect(cleanSeries(series(values)).fixed).toBe(0);
    expect(cleanSeries(series(values), [200]).fixed).toBe(1);
  });

  it("treats a step back to the start after a real move as a plateau only while it stays flat", () => {
    // Up 300, then the market drifts down slowly: no single step back, nothing removed.
    const values = [10_000, 10_300, 10_250, 10_200, 10_150, 10_100, 10_050, 10_000];
    expect(cleanSeries(series(values)).fixed).toBe(0);
  });

  it("uses $25 or 0.6% of the balance as the smallest anomaly", () => {
    expect(stepThreshold([1000, 1000])).toBe(25);
    expect(stepThreshold([12_000, 12_000])).toBeCloseTo(72);
  });
});

describe("downsample and summarize", () => {
  it("keeps the ends and the extremes", () => {
    const points = Array.from({ length: 1000 }, (_, i) => ({ t: i, v: i === 500 ? 5000 : i === 700 ? -5 : i % 7 }));
    const thin = downsample(points, 100);
    expect(thin.length).toBeLessThanOrEqual(103);
    expect(thin[0]).toEqual(points[0]);
    expect(thin.at(-1)).toEqual(points.at(-1));
    expect(thin.some((p) => p.v === 5000)).toBe(true);
    expect(thin.some((p) => p.v === -5)).toBe(true);
    expect(thin.every((p, i) => i === 0 || p.t > thin[i - 1]!.t)).toBe(true);
  });

  it("gives change, percent, min and max", () => {
    const s = summarize([
      { t: 1, v: 100 },
      { t: 2, v: 90 },
      { t: 3, v: 120 },
      { t: 4, v: 110 },
    ])!;
    expect(s).toMatchObject({ change: 10, percent: 10, min: { v: 90 }, max: { v: 120 } });
    expect(summarize([])).toBeNull();
  });
});
