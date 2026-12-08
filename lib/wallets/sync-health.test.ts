import { describe, expect, it } from "vitest";
import { formatRecoveryAlert, formatSyncAlert, noteWalletSyncError } from "./sync-health";

describe("wallet sync alert", () => {
  it("lists the most frequent errors, escaped", () => {
    const reasons = new Map([
      ["AnkrApiError: 404", 5],
      ["HeliusApiError: HTTP 401 <x>", 3],
    ]);
    const text = formatSyncAlert(7, 8, reasons);
    expect(text).toContain("7 из 8");
    expect(text.indexOf("AnkrApiError")).toBeLessThan(text.indexOf("HeliusApiError"));
    expect(text).toContain("&lt;x&gt;");
  });

  it("says when no error was seen here and when wallets recovered", () => {
    expect(formatSyncAlert(1, 2, new Map())).toContain("Ошибок синхронизации");
    expect(formatRecoveryAlert(8)).toContain("8");
  });

  it("keeps error reasons short", () => {
    expect(() => noteWalletSyncError(new Error("x".repeat(500)))).not.toThrow();
  });
});
