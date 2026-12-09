import { describe, expect, it } from "vitest";
import { addDays, kyivDay, kyivMidnight, kyivMinutes, periodsEndingOn, periodTitle } from "./periods";

describe("Kyiv calendar periods", () => {
  it("finds midnight in Kyiv in winter, in summer and around the DST switch", () => {
    expect(new Date(kyivMidnight("2026-12-09")).toISOString()).toBe("2026-12-08T22:00:00.000Z");
    expect(new Date(kyivMidnight("2026-07-01")).toISOString()).toBe("2026-06-30T21:00:00.000Z");
    // 29.03.2026: clocks go forward at 03:00, the day has 23 hours.
    expect(kyivMidnight("2026-03-30") - kyivMidnight("2026-03-29")).toBe(23 * 3_600_000);
    expect(kyivDay(kyivMidnight("2026-12-09"))).toBe("2026-12-09");
    expect(kyivMinutes(Date.parse("2026-12-09T21:55:00Z"))).toBe(23 * 60 + 55);
  });

  it("adds days across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("ends a week on Sunday and a month on its last day", () => {
    expect(periodsEndingOn("2026-12-09").map((p) => p.kind)).toEqual(["day"]);
    const sunday = periodsEndingOn("2026-12-06");
    expect(sunday.map((p) => p.kind)).toEqual(["day", "week"]);
    expect(sunday[1]!.days).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    // 31.01.2027 is a Sunday and the last day of January.
    const both = periodsEndingOn("2027-01-31");
    expect(both.map((p) => p.kind)).toEqual(["day", "week", "month"]);
    expect(both[2]!.days).toHaveLength(31);
    expect(both[2]!.from).toBe(kyivMidnight("2027-01-01"));
    expect(both[2]!.to).toBe(kyivMidnight("2027-02-01"));
    expect(periodsEndingOn("2026-02-28").map((p) => p.kind)).toEqual(["day", "month"]);
  });

  it("names the periods", () => {
    const [day, week] = periodsEndingOn("2026-12-06");
    expect(periodTitle(day!)).toBe("06.12.2026, воскресенье");
    expect(periodTitle(week!)).toBe("30.11 – 06.12.2026");
    expect(periodTitle(periodsEndingOn("2026-11-30")[1]!)).toBe("Ноябрь 2026");
  });
});
