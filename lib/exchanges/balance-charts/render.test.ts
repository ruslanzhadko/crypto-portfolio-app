import { describe, expect, it } from "vitest";
import { dayPeriod } from "./periods";
import { buildChartSvg, chartCaption, renderPng } from "./render";

const period = dayPeriod("2026-12-09");
const points = [12_100, 12_050, 12_400, 12_300].map((v, i) => ({ t: period.from + i * 6 * 3_600_000, v }));

describe("balance chart image", () => {
  it("draws the total, the change and the extremes", () => {
    const svg = buildChartSvg({ period, points, fixed: 2 });
    expect(svg).toContain("$12,300.00");
    expect(svg).toContain("+$200.00  +1.65%");
    expect(svg).toContain("мин $12,050.00");
    expect(svg).toContain("Сглажено аномалий: 2");
    expect(svg).toContain(">21:00<");
  });

  it("writes a short caption", () => {
    expect(chartCaption({ period, points, fixed: 0 })).toBe(
      "📊 <b>Баланс за день</b> · 09.12.2026, среда\n<b>$12,300.00</b>  📈 +$200.00 (+1.65%)",
    );
  });

  it("renders a PNG", async () => {
    const png = await renderPng(buildChartSvg({ period, points, fixed: 0 }));
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(png.length).toBeGreaterThan(10_000);
  });
});
