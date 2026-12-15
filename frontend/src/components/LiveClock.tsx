import { useEffect, useState } from "react";
import { fmtDate, fmtTimeSec, fmtWeekday } from "../format";

export function LiveClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
      <span style={{ fontSize: 13, color: "var(--mb-bar-muted)" }}>
        {fmtWeekday(now)} <span className="tabular">{fmtDate(now)}</span>
      </span>
      <span className="tabular" style={{ fontSize: 22, fontWeight: 600, lineHeight: 1 }}>
        {fmtTimeSec(now)}
      </span>
    </div>
  );
}
