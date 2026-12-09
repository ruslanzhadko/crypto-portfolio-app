import { prisma } from "@/lib/db/prisma";
import { STABLECOINS } from "../deposit-watch";
import type { Period } from "./periods";
import type { Point } from "./series";

/**
 * Points of the balance report, one row per Kyiv day. Days the report did not cover (before charts
 * existed, or while the worker was down) are filled from the capital snapshots the site keeps.
 */

export function encodePoints(points: Point[]) {
  return points.map((p) => [p.t, Math.round(p.v * 100) / 100, p.ok ? 1 : 0]);
}

export function decodePoints(json: unknown): Point[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((row) =>
    Array.isArray(row) && typeof row[0] === "number" && typeof row[1] === "number"
      ? [{ t: row[0], v: row[1], ok: row[2] !== 0 }]
      : [],
  );
}

export async function saveDay(reportId: string, day: string, points: Point[]) {
  const data = encodePoints(points);
  await prisma.balanceReportDay.upsert({
    where: { reportId_day: { reportId, day } },
    create: { reportId, day, points: data },
    update: { points: data },
  });
}

export async function loadDay(reportId: string, day: string) {
  const row = await prisma.balanceReportDay.findUnique({
    where: { reportId_day: { reportId, day } },
    select: { points: true },
  });
  return row ? decodePoints(row.points) : null;
}

/** A snapshot is used only where the report has no point this close. */
const FILL_GAP_MS = 20 * 60_000;

/** Merges points by time; on the same moment the first list wins. */
export function mergePoints(primary: Point[], secondary: Point[]) {
  const sorted = [...primary].sort((a, b) => a.t - b.t);
  const fill = secondary.filter((s) => {
    // Binary search for the nearest primary point.
    let lo = 0,
      hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]!.t < s.t) lo = mid + 1;
      else hi = mid;
    }
    const near = [sorted[lo - 1], sorted[lo]].filter(Boolean) as Point[];
    return near.every((p) => Math.abs(p.t - s.t) > FILL_GAP_MS);
  });
  return [...sorted, ...fill].sort((a, b) => a.t - b.t);
}

/**
 * All points of a period: the report's own rows (plus `extra` still in memory), gaps filled from
 * complete capital snapshots. Three queries, in a window when the database is awake anyway.
 */
export async function periodPoints(reportId: string, userId: string, period: Period, extra: Point[] = []) {
  const [rows, snapshots] = await Promise.all([
    prisma.balanceReportDay
      .findMany({ where: { reportId, day: { in: period.days } }, select: { points: true } })
      .catch(() => [] as { points: unknown }[]),
    prisma.portfolioCapitalSnapshot.findMany({
      where: { userId, complete: true, bucket: { gte: new Date(period.from), lte: new Date(period.to) } },
      orderBy: { bucket: "asc" },
      select: { bucket: true, totalUsd: true },
    }),
  ]);
  const own = mergePoints(extra, rows.flatMap((r) => decodePoints(r.points)));
  const filled = mergePoints(
    own,
    snapshots.map((s) => ({ t: s.bucket.getTime(), v: Number(s.totalUsd.toFixed(2)), ok: true })),
  );
  return filled.filter((p) => p.t >= period.from && p.t <= period.to);
}

/** Dollar amounts of the period's completed stablecoin deposits and withdrawals on exchanges. */
export async function transferAmounts(userId: string, period: Period) {
  const rows = await prisma.exchangeTransfer.findMany({
    where: {
      connection: { userId },
      status: "completed",
      occurredAt: { gte: new Date(period.from - 3_600_000), lte: new Date(period.to) },
    },
    select: { asset: true, amount: true },
    take: 500,
  });
  return rows.filter((r) => STABLECOINS.has(r.asset.toUpperCase())).map((r) => Number(r.amount.toFixed(2)));
}

