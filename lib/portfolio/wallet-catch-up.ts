import { prisma } from "@/lib/db/prisma";

/**
 * A wallet that has not synced for a long time keeps its old value in the capital total. When it
 * finally syncs, the whole difference lands in one snapshot: days of price moves and transfers
 * show up as today's gain or loss (and money already moved to an exchange stops being counted
 * twice). Such catch-ups are found from the sync time each snapshot stores per wallet, shown as
 * events and left out of the period's change.
 */
export const CATCH_UP_GAP_MS = 12 * 3_600_000;

export interface WalletCatchUp {
  at: number;
  walletId: string;
  deltaUsd: number;
  /** How long the wallet went without a sync. */
  gapMs: number;
}

type Row = { bucket: Date; id: string; delta: string | null; gap_ms: number | null };

export async function walletCatchUps(userId: string, since: Date): Promise<WalletCatchUp[]> {
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT bucket, id, delta::text AS delta,
           (EXTRACT(EPOCH FROM synced - prev_synced) * 1000)::float8 AS gap_ms
    FROM (
      SELECT s.bucket, e->>'id' AS id,
             (e->>'valueUsd')::numeric - lag((e->>'valueUsd')::numeric) OVER w AS delta,
             (e->>'syncedAt')::timestamptz AS synced,
             lag((e->>'syncedAt')::timestamptz) OVER w AS prev_synced
      FROM "PortfolioCapitalSnapshot" s, jsonb_array_elements(s.sources::jsonb) e
      WHERE s."userId" = ${userId} AND s.bucket >= ${since} AND e->>'kind' = 'wallet'
      WINDOW w AS (PARTITION BY e->>'id' ORDER BY s.bucket)
    ) x
    WHERE prev_synced IS NOT NULL AND synced - prev_synced > ${`${CATCH_UP_GAP_MS} milliseconds`}::interval
    ORDER BY bucket`;
  return rows.flatMap((r) => {
    const deltaUsd = Number(r.delta);
    if (!Number.isFinite(deltaUsd) || r.gap_ms === null) return [];
    return [{ at: r.bucket.getTime(), walletId: r.id, deltaUsd, gapMs: r.gap_ms }];
  });
}

/** The part of a change between two moments that is catch-ups, not market or money moves. */
export function catchUpTotal(catchUps: readonly WalletCatchUp[], after: number, upTo: number): number {
  return catchUps
    .filter((c) => c.at > after && c.at <= upTo)
    .reduce((total, c) => total + c.deltaUsd, 0);
}
