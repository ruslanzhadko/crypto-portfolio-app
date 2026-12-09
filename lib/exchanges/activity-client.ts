import {
  ACTIVITY_IDLE_POLL_MS,
  ACTIVITY_LONG_POLL_MS,
  ACTIVITY_POLL_MS,
  ACTIVITY_TTL_MS,
} from "./config";
import {
  parseViewRequests,
  type PositionViewRequest,
} from "../positions/view-requests";

export type ActivityClient = {
  /**
   * Current viewers; polls the web app every ACTIVITY_POLL_MS with viewers, else every
   * ACTIVITY_IDLE_POLL_MS. With nobody watching and `maxWaitMs` > 0 the request is held open by
   * the site until a viewer arrives (long poll), so it is sent on every call.
   */
  poll(now?: number, maxWaitMs?: number): Promise<Set<string>>;
  isActive(userId: string): boolean;
  /** Moment position alert settings last changed, from the same response; null when unknown. */
  positionAlertsVersion(): number | null;
  /** Bot requests for fresh positions that were not handed out yet. */
  takePositionViews(): PositionViewRequest[];
};

type Fetch = typeof fetch;

/**
 * Worker side of the viewer signal. Without configuration the worker keeps the
 * legacy behaviour: every user is treated as active (always the fast cadence).
 */
export function createActivityClient(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: Fetch = fetch,
): ActivityClient | null {
  const url = env.EXCHANGE_ACTIVITY_URL;
  const secret = env.EXCHANGE_WORKER_SIGNAL_SECRET?.trim();
  if (!url || !secret) return null;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secret}`,
  };
  // Lets the worker reach a protected Preview deployment.
  if (env.EXCHANGE_ACTIVITY_BYPASS)
    headers["x-vercel-protection-bypass"] = env.EXCHANGE_ACTIVITY_BYPASS;
  // Last time each user was reported; keeps viewers through a failed poll.
  const seen = new Map<string, number>();
  let polledAt = Number.NEGATIVE_INFINITY;
  let failures = 0;
  let alertsVersion: number | null = null;
  // The site's clock at the last answer: a viewer who arrived after it ends the next long poll.
  let serverTime: number | null = null;
  // Requests stay in the response until they expire: each is handed out once.
  let views: PositionViewRequest[] = [];
  let handedOut = new Set<string>();

  const active = (now: number) => {
    for (const [id, at] of seen) if (now - at > ACTIVITY_TTL_MS) seen.delete(id);
    return new Set(seen.keys());
  };

  return {
    async poll(now = Date.now(), maxWaitMs = 0) {
      const watched = active(now).size > 0;
      const wait =
        !watched && serverTime !== null
          ? Math.min(ACTIVITY_LONG_POLL_MS, Math.max(0, Math.floor(maxWaitMs)))
          : 0;
      const every = watched ? ACTIVITY_POLL_MS : ACTIVITY_IDLE_POLL_MS;
      if (!wait && now - polledAt < every) return active(now);
      polledAt = now;
      try {
        let target = url;
        if (wait) {
          const u = new URL(url);
          u.searchParams.set("wait", String(wait));
          u.searchParams.set("after", String(serverTime));
          target = u.toString();
        }
        const res = await fetchImpl(target, {
          headers,
          signal: AbortSignal.timeout(5000 + wait),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body: unknown = await res.json();
        const users =
          body &&
          typeof body === "object" &&
          "users" in body &&
          Array.isArray(body.users)
            ? body.users.filter((u): u is string => typeof u === "string")
            : null;
        if (!users) throw new Error("Malformed activity response");
        for (const id of users) seen.set(id, now);
        const at = (body as { serverTime?: unknown }).serverTime;
        serverTime = typeof at === "number" ? at : null;
        const version = (body as { positionAlertsVersion?: unknown }).positionAlertsVersion;
        alertsVersion = typeof version === "number" ? version : null;
        views = parseViewRequests((body as { positionViews?: unknown }).positionViews, now);
        const listed = new Set(views.map((r) => r.id));
        handedOut = new Set([...handedOut].filter((id) => listed.has(id)));
        // A user missing from the response stopped viewing (entries expire there).
        for (const id of [...seen.keys()])
          if (!users.includes(id)) seen.delete(id);
        failures = 0;
      } catch {
        if (failures++ % 30 === 0)
          console.error(
            "[exchange-worker] Activity signal unavailable; keeping the last known viewers.",
          );
      }
      return active(now);
    },
    isActive(userId: string) {
      return seen.has(userId);
    },
    positionAlertsVersion() {
      return alertsVersion;
    },
    takePositionViews() {
      const fresh = views.filter((r) => !handedOut.has(r.id));
      for (const r of fresh) handedOut.add(r.id);
      return fresh;
    },
  };
}
