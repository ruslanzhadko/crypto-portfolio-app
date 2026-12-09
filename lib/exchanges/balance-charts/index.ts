import { sendTelegramPhoto } from "@/lib/services/telegram";
import { periodsEndingOn, type Period } from "./periods";
import { buildChartSvg, chartCaption, renderPng } from "./render";
import { cleanSeries, downsample, type Point } from "./series";
import { periodPoints, transferAmounts } from "./store";

/** Enough for a sharp line across the 1280 px plot; a month of 5-minute points is ~8,900. */
const MAX_DRAWN_POINTS = 720;

export async function buildPeriodChart(reportId: string, userId: string, period: Period, extra: Point[] = []) {
  const [raw, transfers] = await Promise.all([
    periodPoints(reportId, userId, period, extra),
    transferAmounts(userId, period).catch(() => [] as number[]),
  ]);
  if (raw.length < 2) return null;
  const { points, fixed } = cleanSeries(raw, transfers);
  const input = { period, points: downsample(points, MAX_DRAWN_POINTS), fixed };
  return { png: await renderPng(buildChartSvg(input)), caption: chartCaption(input) };
}

/**
 * Charts of everything that ended with `day`: the day, on Sunday the week, on the last day of a
 * month the month. Returns how many were sent.
 */
export async function sendPeriodCharts(
  report: { id: string; userId: string; chatId: string },
  day: string,
  extra: Point[] = [],
) {
  let sent = 0;
  for (const period of periodsEndingOn(day)) {
    try {
      const chart = await buildPeriodChart(report.id, report.userId, period, extra);
      if (!chart) continue;
      await sendTelegramPhoto(report.chatId, chart.png, chart.caption);
      sent++;
    } catch {
      console.warn(`[balance-chart] ${period.kind} chart not sent`);
    }
  }
  return sent;
}

export { kyivDay, kyivMinutes, kyivMidnight } from "./periods";
export type { Point } from "./series";
export { loadDay, saveDay } from "./store";
