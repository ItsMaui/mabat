// Date/time formatting: DD/MM/YYYY, 24h HH:MM, always Asia/Jerusalem (spec §0.3).
const TZ = "Asia/Jerusalem";

const dateFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const secFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const weekdayFmt = new Intl.DateTimeFormat("he-IL", { timeZone: TZ, weekday: "long" });

const toDate = (d: Date | string) => (typeof d === "string" ? new Date(d) : d);

export const fmtDate = (d: Date | string) => dateFmt.format(toDate(d)); // 14/12/2026
export const fmtTime = (d: Date | string) => timeFmt.format(toDate(d)); // 08:00
export const fmtTimeSec = (d: Date | string) => secFmt.format(toDate(d)); // 08:00:05
export const fmtDateTime = (d: Date | string) => `${fmtDate(d)} ${fmtTime(d)}`;
export const fmtWeekday = (d: Date | string) => weekdayFmt.format(toDate(d)); // יום שני

const partsFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/** Israel wall-clock parts of an instant: { date: "YYYY-MM-DD", time: "HH:MM" }. */
export function localParts(d: Date | string): { date: string; time: string } {
  const p = Object.fromEntries(partsFmt.formatToParts(toDate(d)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** "YYYY-MM-DD" of a calendar day picked in a date picker (browser-local Date). */
export const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Calendar Date (browser-local midnight) for "YYYY-MM-DD", for date pickers. */
export const dayToDate = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};

/** Picker Date (browser-local) showing the Israel wall-clock of a server instant or a naive "YYYY-MM-DDTHH:MM". */
export function toPickerDateTime(v: string): Date {
  const naive = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? v : (({ date, time }) => `${date}T${time}`)(localParts(v));
  const [date, time] = naive.split("T");
  const d = dayToDate(date);
  const [h, m] = time.split(":").map(Number);
  d.setHours(h, m, 0, 0);
  return d;
}

/** Naive "YYYY-MM-DDTHH:MM" (Israel time for the server) from a picker Date. */
export const fromPickerDateTime = (d: Date) =>
  `${isoDay(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

export const addDays = (s: string, n: number) => {
  const d = dayToDate(s);
  d.setDate(d.getDate() + n); // calendar arithmetic, DST-safe
  return isoDay(d);
};

/** "DD/MM" from "YYYY-MM-DD" */
export const fmtDayShort = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
export const fmtDay = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
const dayWeekdayFmt = new Intl.DateTimeFormat("he-IL", { weekday: "long", timeZone: "UTC" });
export const fmtDayWeekday = (s: string) => dayWeekdayFmt.format(new Date(`${s}T12:00:00Z`));

const monthFmt = new Intl.DateTimeFormat("he-IL", { timeZone: "UTC", month: "long", year: "numeric" });
/** "YYYY-MM" → "דצמבר 2026". */
export const fmtMonth = (ym: string) => monthFmt.format(new Date(`${ym}-15T12:00:00Z`));
