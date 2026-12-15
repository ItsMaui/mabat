// Sunrise / sunset for the Galilee, computed locally (no external service; spec §0.2).
// Standard sunrise equation, accurate to a minute or two, which is all the board needs.
const LAT = 33.0;
const LON = 35.5;
const rad = Math.PI / 180;

function julian(d: Date) {
  return d.getTime() / 86_400_000 + 2440587.5;
}
function fromJulian(j: number) {
  return new Date((j - 2440587.5) * 86_400_000);
}

/** Sunrise and sunset of a calendar day ("YYYY-MM-DD", Israel). */
export function sunTimes(day: string): { sunrise: Date; sunset: Date } {
  const noon = new Date(`${day}T10:00:00Z`); // ~noon in Israel
  const n = Math.round(julian(noon) - 2451545.0 + 0.0008);
  const jStar = n - LON / 360;
  const m = (357.5291 + 0.98560028 * jStar) % 360;
  const c = 1.9148 * Math.sin(m * rad) + 0.02 * Math.sin(2 * m * rad) + 0.0003 * Math.sin(3 * m * rad);
  const lambda = (m + c + 180 + 102.9372) % 360;
  const transit = 2451545.0 + jStar + 0.0053 * Math.sin(m * rad) - 0.0069 * Math.sin(2 * lambda * rad);
  const decl = Math.asin(Math.sin(lambda * rad) * Math.sin(23.4397 * rad));
  const cosW =
    (Math.sin(-0.833 * rad) - Math.sin(LAT * rad) * Math.sin(decl)) / (Math.cos(LAT * rad) * Math.cos(decl));
  const w = Math.acos(Math.min(1, Math.max(-1, cosW))) / rad;
  return { sunrise: fromJulian(transit - w / 360), sunset: fromJulian(transit + w / 360) };
}

/** Is it night in the north right now (between sunset and sunrise)? */
export function isNight(now: Date, today: string): boolean {
  const { sunrise, sunset } = sunTimes(today);
  return now < sunrise || now >= sunset;
}
