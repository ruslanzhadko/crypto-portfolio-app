import { describe, expect, it, vi } from "vitest";
import { createFeedViewerSignal } from "./viewer-signal";

const env = {
  EXCHANGE_ACTIVITY_URL: "https://example.test/api/worker/activity",
  EXCHANGE_WORKER_SIGNAL_SECRET: "s".repeat(40),
} as unknown as NodeJS.ProcessEnv;
const reply = (body: unknown, ok = true) =>
  vi.fn(async () => ({ ok, status: ok ? 200 : 500, json: async () => body }) as Response);

describe("createFeedViewerSignal", () => {
  it("is disabled without configuration", () => {
    expect(createFeedViewerSignal({} as unknown as NodeJS.ProcessEnv)).toBeNull();
  });

  it("reports a viewer only while feedUntil is in the future", async () => {
    const now = 1_000_000;
    const watched = createFeedViewerSignal(env, reply({ feedUntil: now + 5_000 }))!;
    expect(await watched.poll(now)).toBe(true);
    const idle = createFeedViewerSignal(env, reply({ feedUntil: null }))!;
    expect(await idle.poll(now)).toBe(false);
  });

  it("reads the signal once a minute while the feed is closed", async () => {
    const fetchImpl = reply({ feedUntil: null });
    const idle = createFeedViewerSignal(env, fetchImpl)!;
    expect(await idle.poll(0)).toBe(false);
    expect(await idle.poll(10_000)).toBe(false);
    expect(await idle.poll(50_000)).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await idle.poll(60_000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("keeps polling every tick while the feed is open", async () => {
    const fetchImpl = reply({ feedUntil: 1_000_000 });
    const watched = createFeedViewerSignal(env, fetchImpl)!;
    await watched.poll(0);
    await watched.poll(10_000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("treats an unavailable signal as watched so posts are not delayed", async () => {
    const failing = createFeedViewerSignal(env, reply({}, false))!;
    expect(await failing.poll()).toBe(true);
    const malformed = createFeedViewerSignal(env, reply({ feedUntil: "x" }))!;
    expect(await malformed.poll()).toBe(true);
  });
});
