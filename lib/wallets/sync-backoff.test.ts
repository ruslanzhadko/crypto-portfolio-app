import { describe, expect, it } from "vitest";
import { createSyncBackoff } from "./sync-backoff";

describe("createSyncBackoff", () => {
  it("doubles the wait after each failure up to the cap and forgets a wallet that synced", () => {
    const backoff = createSyncBackoff(100, 300);
    backoff.failed("w", 0);
    expect(backoff.waiting(99)).toEqual(["w"]);
    expect(backoff.waiting(100)).toEqual([]);
    backoff.failed("w", 100); // waits 200
    expect(backoff.waiting(299)).toEqual(["w"]);
    backoff.failed("w", 300); // 400, capped at 300
    expect(backoff.waiting(599)).toEqual(["w"]);
    expect(backoff.waiting(600)).toEqual([]);
    backoff.succeeded("w");
    backoff.failed("w", 1000);
    expect(backoff.waiting(1100)).toEqual([]);
  });
});
