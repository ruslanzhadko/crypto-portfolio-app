import { escapeHtml } from "@/lib/services/telegram";
import { PERIOD_NAMES, periodTitle, SHORT_WEEKDAYS, TZ, weekday, type Period } from "./periods";
import { summarize, type CleanPoint } from "./series";

/** Chart image of a balance period: SVG drawn here, PNG made by resvg (no browser, no network). */

const W = 1280,
  H = 720;
const PLOT = { left: 128, right: W - 64, top: 214, bottom: 628 };
/** resvg does not walk a font list: a missing family falls back to `defaultFontFamily` below. */
const FONT = "Inter";
const FALLBACK_FONT = process.platform === "win32" ? "Segoe UI" : process.platform === "darwin" ? "Helvetica Neue" : "DejaVu Sans";
const COLORS = {
  bg: "#0b0b12",
  text: "#f4f4f8",
  muted: "#8b8ba7",
  grid: "#ffffff14",
  line: "#a78bfa",
  area: "#8b5cf6",
  up: "#4ade80",
  down: "#f87171",
};

export const usd = (v: number, digits = 2) =>
  `$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const signed = (v: number) => `${v < 0 ? "−" : "+"}${usd(v)}`;
const pct = (v: number | null) => (v === null ? "" : `${v < 0 ? "−" : "+"}${Math.abs(v).toFixed(2)}%`);

/** Rough text width for layout (resvg has no text metrics): digits and capitals ~0.6 em. */
const textWidth = (text: string, size: number) =>
  [...text].reduce((w, c) => w + (/[.,:\s]/.test(c) ? 0.3 : /[−+$%]/.test(c) ? 0.62 : 0.6), 0) * size;

function niceStep(range: number, ticks: number) {
  const raw = range / ticks;
  const power = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power);
}

function axisLabel(v: number, step: number) {
  if (step >= 1000) return `$${(v / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}K`;
  if (step >= 100 && Math.abs(v) >= 10_000) return `$${(v / 1000).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}K`;
  return usd(v, step < 1 ? 2 : 0);
}

const hhmm = (t: number) =>
  new Date(t).toLocaleTimeString("en-GB", { timeZone: TZ, hour12: false, hour: "2-digit", minute: "2-digit" });

/** Grid line at `t`; the label at `at` (a week names each day in its middle). */
function timeTicks(p: Period): { t: number; label: string; at?: number }[] {
  const ticks: { t: number; label: string; at?: number }[] = [];
  if (p.kind === "day") {
    for (let h = 0; h <= 24; h += 3) {
      // Hours from local midnight; a DST day is one hour shorter or longer, labels stay on the clock.
      const t = p.from + h * 3_600_000;
      if (t > p.to) break;
      ticks.push({ t, label: h === 24 ? "24:00" : hhmm(t) });
    }
    return ticks;
  }
  const every = p.kind === "week" ? 1 : Math.ceil(p.days.length / 7);
  p.days.forEach((day, i) => {
    if (i % every) return;
    const t = p.from + ((p.to - p.from) * i) / p.days.length;
    const at = p.kind === "week" ? t + (p.to - p.from) / p.days.length / 2 : t;
    ticks.push({ t, at, label: p.kind === "week" ? `${SHORT_WEEKDAYS[weekday(day)]} ${day.slice(8)}` : `${day.slice(8)}.${day.slice(5, 7)}` });
  });
  return ticks;
}

export type ChartInput = { period: Period; points: CleanPoint[]; fixed: number };

export function buildChartSvg({ period, points, fixed }: ChartInput) {
  const s = summarize(points);
  if (!s) throw new Error("No points");
  const lo = s.min.v,
    hi = s.max.v;
  const pad = Math.max((hi - lo) * 0.12, Math.abs(hi) * 0.004, 1);
  const step = niceStep(hi - lo + 2 * pad, 4);
  const y0 = Math.floor((lo - pad) / step) * step,
    y1 = Math.ceil((hi + pad) / step) * step;
  const x = (t: number) => PLOT.left + ((t - period.from) / (period.to - period.from)) * (PLOT.right - PLOT.left);
  const y = (v: number) => PLOT.bottom - ((v - y0) / (y1 - y0)) * (PLOT.bottom - PLOT.top);
  const f = (n: number) => n.toFixed(1);

  const up = s.change >= 0;
  const accent = up ? COLORS.up : COLORS.down;
  const line = points.map((p, i) => `${i ? "L" : "M"}${f(x(p.t))},${f(y(p.v))}`).join("");
  const area = `${line}L${f(x(s.last.t))},${PLOT.bottom}L${f(x(s.first.t))},${PLOT.bottom}Z`;

  const grid: string[] = [];
  for (let v = y0; v <= y1 + step / 2; v += step)
    grid.push(
      `<line x1="${PLOT.left}" x2="${PLOT.right}" y1="${f(y(v))}" y2="${f(y(v))}" stroke="${COLORS.grid}"/>`,
      `<text x="${PLOT.left - 16}" y="${f(y(v) + 6)}" text-anchor="end" font-size="18" fill="${COLORS.muted}">${axisLabel(v, step)}</text>`,
    );
  for (const tick of timeTicks(period))
    grid.push(
      `<line x1="${f(x(tick.t))}" x2="${f(x(tick.t))}" y1="${PLOT.top}" y2="${PLOT.bottom}" stroke="${COLORS.grid}" stroke-dasharray="2 6"/>`,
      `<text x="${f(x(tick.at ?? tick.t))}" y="${PLOT.bottom + 34}" text-anchor="middle" font-size="18" fill="${COLORS.muted}">${tick.label}</text>`,
    );

  // Highest and lowest point, labelled away from the line and inside the plot.
  const marker = (p: CleanPoint, color: string, above: boolean) => {
    const cx = x(p.t),
      cy = y(p.v);
    const label = usd(p.v);
    const half = textWidth(label, 18) / 2 + 4;
    const tx = Math.min(PLOT.right - half, Math.max(PLOT.left + half, cx));
    const ty = above ? cy - 16 : cy + 30;
    return `<circle cx="${f(cx)}" cy="${f(cy)}" r="5" fill="${COLORS.bg}" stroke="${color}" stroke-width="3"/>
<text x="${f(tx)}" y="${f(ty)}" text-anchor="middle" font-size="18" font-weight="600" fill="${color}">${label}</text>`;
  };
  // The last point has its own dot and is the big number above: no second label on it.
  const markers =
    s.max.t === s.min.t
      ? ""
      : (s.max.t !== s.last.t ? marker(s.max, COLORS.up, true) : "") +
        (s.min.t !== s.last.t ? marker(s.min, COLORS.down, false) : "");

  const changeText = `${signed(s.change)}  ${pct(s.percent)}`.trim();
  const pillWidth = textWidth(changeText, 26) + 48;
  const name = PERIOD_NAMES[period.kind];
  const footer = fixed
    ? `Сглажено аномалий: ${fixed} (переводы, сбои чтения)`
    : "Аномалий не найдено";
  const lastX = x(s.last.t),
    lastY = y(s.last.v);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">
<defs>
  <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${COLORS.area}" stop-opacity="0.38"/>
    <stop offset="1" stop-color="${COLORS.area}" stop-opacity="0"/>
  </linearGradient>
  <radialGradient id="glow" cx="0.12" cy="0" r="0.9">
    <stop offset="0" stop-color="#7c3aed" stop-opacity="0.22"/>
    <stop offset="1" stop-color="#7c3aed" stop-opacity="0"/>
  </radialGradient>
  <clipPath id="plot"><rect x="${PLOT.left}" y="${PLOT.top - 40}" width="${PLOT.right - PLOT.left}" height="${PLOT.bottom - PLOT.top + 40}"/></clipPath>
</defs>
<rect width="${W}" height="${H}" fill="${COLORS.bg}"/>
<rect width="${W}" height="${H}" fill="url(#glow)"/>
<text x="64" y="76" font-size="24" fill="${COLORS.muted}"><tspan font-weight="600" fill="${COLORS.text}">${escapeHtml(name)}</tspan>  ·  ${escapeHtml(periodTitle(period))}</text>
<text x="64" y="148" font-size="60" font-weight="700" fill="${COLORS.text}">${usd(s.last.v)}</text>
<rect x="${f(W - 64 - pillWidth)}" y="104" width="${f(pillWidth)}" height="48" rx="24" fill="${accent}" fill-opacity="0.14"/>
<text x="${f(W - 64 - pillWidth / 2)}" y="137" text-anchor="middle" font-size="26" font-weight="600" fill="${accent}">${changeText}</text>
<text x="${W - 64}" y="76" text-anchor="end" font-size="20" fill="${COLORS.muted}">мин ${usd(s.min.v)}  ·  макс ${usd(s.max.v)}</text>
${grid.join("\n")}
<line x1="${PLOT.left}" x2="${PLOT.right}" y1="${f(y(s.first.v))}" y2="${f(y(s.first.v))}" stroke="#ffffff40" stroke-dasharray="6 8"/>
<g clip-path="url(#plot)">
  <path d="${area}" fill="url(#area)"/>
  <path d="${line}" fill="none" stroke="${COLORS.line}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
</g>
${markers}
<circle cx="${f(lastX)}" cy="${f(lastY)}" r="13" fill="${COLORS.line}" fill-opacity="0.25"/>
<circle cx="${f(lastX)}" cy="${f(lastY)}" r="6" fill="${COLORS.line}"/>
<text x="64" y="${H - 28}" font-size="18" fill="${COLORS.muted}"><tspan font-weight="700" fill="${COLORS.text}">Crypto</tspan><tspan font-weight="700" fill="${COLORS.line}">Portfolio</tspan>   время киевское</text>
<text x="${W - 64}" y="${H - 28}" text-anchor="end" font-size="18" fill="${COLORS.muted}">${footer}</text>
</svg>`;
}

/** Caption under the photo (Telegram HTML). */
export function chartCaption({ period, points, fixed }: ChartInput) {
  const s = summarize(points)!;
  const icon = s.change === 0 ? "▫️" : s.change < 0 ? "📉" : "📈";
  const lines = [
    `📊 <b>${PERIOD_NAMES[period.kind]}</b> · ${periodTitle(period)}`,
    `<b>${usd(s.last.v)}</b>  ${icon} ${signed(s.change)}${s.percent === null ? "" : ` (${pct(s.percent)})`}`,
  ];
  if (fixed) lines.push(`<i>Сглажено аномалий: ${fixed}</i>`);
  return lines.join("\n");
}

/** PNG at 1.5× for sharp text; the native module loads only when a chart is drawn. */
export async function renderPng(svg: string): Promise<Buffer> {
  const { Resvg } = await import("@resvg/resvg-js");
  const image = new Resvg(svg, {
    fitTo: { mode: "width", value: W * 1.5 },
    // A slim Linux image has fonts but no fontconfig, so the font folder is named explicitly.
    font: {
      loadSystemFonts: true,
      fontDirs: process.platform === "linux" ? ["/usr/share/fonts"] : [],
      defaultFontFamily: FALLBACK_FONT,
    },
  });
  return image.render().asPng();
}

