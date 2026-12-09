/**
 * Balance series for the day / week / month charts: cleaning and summary.
 *
 * Anomalies the chart must not show:
 * - a point read while something failed (an exchange answered with an error and its stored value was
 *   used, or a wallet sync was still running): `ok` is false;
 * - money moved between own accounts counted twice or not at all until both sides synced: the total
 *   jumps in one step, stays on a plateau and jumps back.
 */

export type Point = { t: number; v: number; ok: boolean };
export type CleanPoint = { t: number; v: number };

/** Smallest step treated as a possible anomaly: $25 or 0.6% of the balance, whichever is larger. */
export function stepThreshold(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)]! : 0;
  return Math.max(25, Math.abs(median) * 0.006);
}

const PLATEAU_MS = 90 * 60_000;
/** A jump that matches a known transfer may wait this long for the other side to sync. */
const TRANSFER_PLATEAU_MS = 6 * 3_600_000;
/** A failed read is replaced only when good points surround it this closely. */
const GAP_MS = 20 * 60_000;

const matchesTransfer = (jump: number, transfers: number[]) =>
  transfers.some((a) => Math.abs(Math.abs(jump) - a) <= a * 0.1 + 5);

function interpolate(a: CleanPoint, b: CleanPoint, t: number) {
  return b.t === a.t ? a.v : a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
}

/**
 * Returns the cleaned series and how many anomalies were smoothed. `transfersUsd`: dollar amounts of
 * the period's deposits and withdrawals, which let a transfer plateau last longer than 90 minutes.
 */
export function cleanSeries(input: Point[], transfersUsd: number[] = []) {
  const sorted = [...input]
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
    .sort((a, b) => a.t - b.t)
    .filter((p, i, all) => i === 0 || p.t !== all[i - 1]!.t);
  let fixed = 0;
  const threshold = stepThreshold(sorted.map((p) => p.v));

  // 1. Failed reads between good ones: the value of the good neighbours instead.
  const good = sorted.filter((p) => p.ok);
  const points: CleanPoint[] = [];
  let g = 0;
  for (const p of sorted) {
    if (p.ok) {
      points.push({ t: p.t, v: p.v });
      continue;
    }
    while (g < good.length && good[g]!.t < p.t) g++;
    const before = good[g - 1],
      after = good[g];
    if (before && after && p.t - before.t <= GAP_MS && after.t - p.t <= GAP_MS) {
      const v = interpolate(before, after, p.t);
      if (Math.abs(v - p.v) > threshold / 2) fixed++;
      points.push({ t: p.t, v });
    } else points.push({ t: p.t, v: p.v });
  }

  // 2. Step, plateau, step back: the plateau is replaced by a line between its ends.
  for (let i = 1; i < points.length; i++) {
    const base = points[i - 1]!;
    const jump = points[i]!.v - base.v;
    if (Math.abs(jump) <= threshold) continue;
    const span = matchesTransfer(jump, transfersUsd) ? TRANSFER_PLATEAU_MS : PLATEAU_MS;
    for (let j = i + 1; j < points.length && points[j]!.t - points[i]!.t <= span; j++) {
      const offset = points[j]!.v - base.v;
      if (Math.abs(offset) <= Math.abs(jump) * 0.3) {
        for (let k = i; k < j; k++) points[k] = { t: points[k]!.t, v: interpolate(base, points[j]!, points[k]!.t) };
        fixed++;
        i = j;
        break;
      }
      // Left the plateau some other way (the market moved): a real change, keep it.
      if (Math.abs(offset - jump) > Math.abs(jump) * 0.5) break;
    }
  }
  return { points, fixed };
}

/** Last value in each time bucket, so a month fits the chart width; first and last points kept. */
export function downsample(points: CleanPoint[], maxPoints: number): CleanPoint[] {
  if (points.length <= maxPoints || points.length < 3) return points;
  const first = points[0]!,
    last = points.at(-1)!;
  const size = (last.t - first.t) / (maxPoints - 2) || 1;
  const buckets = new Map<number, CleanPoint>();
  for (let i = 1; i < points.length - 1; i++)
    buckets.set(Math.floor((points[i]!.t - first.t) / size), points[i]!);
  // The highest and lowest points stay, so the chart shows the same extremes as the caption.
  const { min, max } = summarize(points)!;
  const kept = new Set([first, ...buckets.values(), min, max, last]);
  return [...kept].sort((a, b) => a.t - b.t);
}

export function summarize(points: CleanPoint[]) {
  if (!points.length) return null;
  const first = points[0]!,
    last = points.at(-1)!;
  let min = first,
    max = first;
  for (const p of points) {
    if (p.v < min.v) min = p;
    if (p.v > max.v) max = p;
  }
  const change = last.v - first.v;
  return { first, last, min, max, change, percent: first.v ? (change / first.v) * 100 : null };
}
