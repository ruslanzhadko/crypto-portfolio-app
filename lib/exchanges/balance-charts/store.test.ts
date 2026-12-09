import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/prisma", () => ({ prisma: {} }));
import { decodePoints, encodePoints, mergePoints } from "./store";

describe("balance chart points", () => {
  it("stores points compactly and reads back only valid rows", () => {
    const points = [
      { t: 1, v: 12_000.126, ok: true },
      { t: 2, v: 11_999, ok: false },
    ];
    const json = encodePoints(points);
    expect(json).toEqual([
      [1, 12_000.13, 1],
      [2, 11_999, 0],
    ]);
    expect(decodePoints([...json, ["x", 1], null])).toEqual([
      { t: 1, v: 12_000.13, ok: true },
      { t: 2, v: 11_999, ok: false },
    ]);
    expect(decodePoints({})).toEqual([]);
  });

  it("fills only the gaps of the report's own points with snapshots", () => {
    const M = 60_000;
    const own = [0, 5, 10, 120].map((m) => ({ t: m * M, v: 100, ok: true }));
    const snapshots = [5, 30, 60, 90, 115].map((m) => ({ t: m * M, v: 200, ok: true }));
    expect(mergePoints(own, snapshots).map((p) => [p.t / M, p.v])).toEqual([
      [0, 100],
      [5, 100],
      [10, 100],
      [60, 200],
      [90, 200],
      [120, 100],
    ]);
  });
});
