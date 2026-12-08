import { describe, expect, it, vi } from "vitest";
import { isTransientStatus, withProviderRetry } from "./provider-retry";

const noWait = async () => {};

describe("withProviderRetry", () => {
  it("retries a transient failure and returns the later answer", async () => {
    const call = vi.fn().mockRejectedValueOnce(new Error("429")).mockResolvedValueOnce("ok");
    await expect(withProviderRetry(call, () => true, [1, 1], noWait)).resolves.toBe("ok");
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("gives up after the last delay", async () => {
    const call = vi.fn().mockRejectedValue(new Error("down"));
    await expect(withProviderRetry(call, () => true, [1, 1], noWait)).rejects.toThrow("down");
    expect(call).toHaveBeenCalledTimes(3);
  });

  it("does not retry a permanent failure", async () => {
    const call = vi.fn().mockRejectedValue(new Error("bad key"));
    await expect(withProviderRetry(call, () => false, [1, 1], noWait)).rejects.toThrow("bad key");
    expect(call).toHaveBeenCalledTimes(1);
  });
});

describe("isTransientStatus", () => {
  it("treats rate limits, server errors and no answer as transient, key errors as permanent", () => {
    expect([undefined, 408, 429, 500, 503].every(isTransientStatus)).toBe(true);
    expect([400, 401, 403, 404].some(isTransientStatus)).toBe(false);
  });
});
