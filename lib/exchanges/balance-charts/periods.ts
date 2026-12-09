/** Calendar periods in Kyiv time: a day, a Monday-to-Sunday week, a calendar month. */

export const TZ = "Europe/Kyiv";
export type ChartKind = "day" | "week" | "month";
export type Period = { kind: ChartKind; id: string; from: number; to: number; days: string[] };

/** Calendar day in Kyiv, e.g. 2026-11-28. */
export const kyivDay = (at: number) => new Date(at).toLocaleDateString("en-CA", { timeZone: TZ });

/** Kyiv clock at `at` as minutes since midnight. */
export function kyivMinutes(at: number) {
  const [h, m] = new Date(at)
    .toLocaleTimeString("en-GB", { timeZone: TZ, hour12: false, hour: "2-digit", minute: "2-digit" })
    .split(":")
    .map(Number);
  return (h! % 24) * 60 + m!;
}

/** Epoch of 00:00 Kyiv on `day` (DST-aware). */
export function kyivMidnight(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  const utc = Date.UTC(y!, m! - 1, d!);
  // Offset of Kyiv from UTC around that moment, taken twice for the DST switch.
  return utc - offsetMs(utc - offsetMs(utc));
}

const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function offsetMs(at: number) {
  const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - Math.floor(at / 1000) * 1000;
}

export function addDays(day: string, n: number) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
}

function daysBetween(first: string, last: string) {
  const days: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d);
  return days;
}

/** 0 = Monday … 6 = Sunday. */
const weekday = (day: string) => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;

export function dayPeriod(day: string): Period {
  return { kind: "day", id: day, from: kyivMidnight(day), to: kyivMidnight(addDays(day, 1)), days: [day] };
}

/** The periods that end with `day`: always the day, the week on Sunday, the month on its last day. */
export function periodsEndingOn(day: string): Period[] {
  const periods = [dayPeriod(day)];
  if (weekday(day) === 6) {
    const first = addDays(day, -6);
    periods.push({ kind: "week", id: first, from: kyivMidnight(first), to: kyivMidnight(addDays(day, 1)), days: daysBetween(first, day) });
  }
  if (addDays(day, 1).slice(8) === "01") {
    const first = `${day.slice(0, 7)}-01`;
    periods.push({ kind: "month", id: day.slice(0, 7), from: kyivMidnight(first), to: kyivMidnight(addDays(day, 1)), days: daysBetween(first, day) });
  }
  return periods;
}

const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
const WEEKDAYS = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];
export const SHORT_WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

const ddmm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;

/** Title of a period, e.g. "09.12.2026, вторник", "01.12 – 07.12.2026", "Декабрь 2026". */
export function periodTitle(p: Period) {
  if (p.kind === "day") return `${ddmm(p.id)}.${p.id.slice(0, 4)}, ${WEEKDAYS[weekday(p.id)]}`;
  if (p.kind === "week") return `${ddmm(p.days[0]!)} – ${ddmm(p.days.at(-1)!)}.${p.days.at(-1)!.slice(0, 4)}`;
  const month = MONTHS[Number(p.id.slice(5, 7)) - 1]!;
  return `${month[0]!.toUpperCase()}${month.slice(1)} ${p.id.slice(0, 4)}`;
}

export const PERIOD_NAMES: Record<ChartKind, string> = { day: "Баланс за день", week: "Баланс за неделю", month: "Баланс за месяц" };

export { ddmm, weekday };
