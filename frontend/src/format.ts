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
