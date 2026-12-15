import { useQuery } from "@tanstack/react-query";
import { Tooltip } from "@mantine/core";
import { api, type CurrentShifts } from "../api";
import { fmtTime } from "../format";
import { he } from "../he";
import { OperatorAvatar } from "./OperatorAvatar";

export function CurrentShift() {
  const { data } = useQuery({
    queryKey: ["shifts", "current"],
    queryFn: () => api<CurrentShifts>("/shifts/current"),
    refetchInterval: 60_000,
  });
  const shifts = data?.current ?? [];

  if (!shifts.length) return <span style={chip}>{he.topbar.noShift}</span>;
  // Several shifts may be active at once (overlapping scheme, e.g. 12-8-8): one chip each
  return (
    <div style={{ display: "flex", gap: 8, minWidth: 0 }}>
      {shifts.map((s) => (
        <span key={s.id} style={chip}>
          <span style={{ color: "var(--mb-bar-muted)", fontSize: 13 }}>
            {he.topbar.shift} <b style={{ color: "var(--mb-bar-ink)", fontWeight: 600 }}>{s.type_name}</b>{" "}
            <span className="tabular">
              {fmtTime(s.starts_at)}–{fmtTime(s.ends_at)}
            </span>
          </span>
          {s.operators.length ? (
            <span style={{ display: "flex" }}>
              {s.operators.map((o, i) => (
                <Tooltip key={o.id} label={o.full_name}>
                  <span style={{ marginInlineStart: i ? -6 : 0, display: "flex" }}>
                    <OperatorAvatar person={o} size={26} ring="var(--mb-bar-2)" />
                  </span>
                </Tooltip>
              ))}
            </span>
          ) : (
            <span style={{ fontSize: 13, color: "var(--mb-bar-muted)" }}>{he.topbar.noOperators}</span>
          )}
        </span>
      ))}
    </div>
  );
}

const chip: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  height: 36,
  paddingInline: "14px 6px",
  borderRadius: 999,
  background: "var(--mb-bar-2)",
  border: "1px solid var(--mb-bar-line)",
  fontSize: 13,
  color: "var(--mb-bar-muted)",
};
