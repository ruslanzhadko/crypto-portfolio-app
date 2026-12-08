import { describe, expect, it } from "vitest";
import { AnkrApiError } from "@/lib/services/ankr";
import { HeliusApiError, HeliusConfigError } from "@/lib/services/helius";
import { TonApiError } from "@/lib/services/tonapi";
import { walletSyncErrorCode, walletSyncErrorReason } from "./sync-errors";

describe("walletSyncErrorCode", () => {
  it("separates key problems, rate limits and outages", () => {
    expect(walletSyncErrorCode(new AnkrApiError("x", 404))).toBe("PROVIDER_CONFIG");
    expect(walletSyncErrorCode(new HeliusApiError("x", 401))).toBe("PROVIDER_CONFIG");
    expect(walletSyncErrorCode(new HeliusConfigError("x"))).toBe("PROVIDER_CONFIG");
    expect(walletSyncErrorCode(new TonApiError("x", 429))).toBe("PROVIDER_BUSY");
    expect(walletSyncErrorCode(new AnkrApiError("timeout"))).toBe("PROVIDER_DOWN");
    expect(walletSyncErrorCode(new HeliusApiError("x", 502))).toBe("PROVIDER_DOWN");
    expect(walletSyncErrorCode(new Error("db"))).toBe("UNKNOWN");
  });

  it("keeps response text out of the reason when a status is known", () => {
    expect(walletSyncErrorReason(new AnkrApiError("Ankr недоступний: <html>", 404))).toBe(
      "Ankr: HTTP 404 (PROVIDER_CONFIG)",
    );
  });
});
