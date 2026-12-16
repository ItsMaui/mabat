import { useState } from "react";
import { Link } from "react-router-dom";
import { Tooltip, UnstyledButton } from "@mantine/core";
import { he } from "../../he";
import classes from "./Charts.module.css";

export interface BarRow {
  id: string;
  label: string;
  sub?: string | null; // a second line under the label (unit, ...)
  value: number;
  valueText: string; // printed at the bar's end: one number
  tip?: string[]; // more numbers, in the tooltip (and in the table view)
  href?: string;
  color?: string; // a CSS var; default slot 1
}

/** Ranked horizontal bars, growing from the start (right) side; the value at the bar's end. */
export function RankBars({ rows, limit = 8 }: { rows: BarRow[]; limit?: number }) {
  const [all, setAll] = useState(false);
  const max = Math.max(...rows.map((r) => r.value), 0) || 1;
  const shown = all ? rows : rows.slice(0, limit);
  return (
    <div className={`${classes.root} ${classes.bars}`}>
      {shown.map((r) => {
        const body = (
          <>
            <span className={classes.barLabel}>
              {r.label}
              {r.sub && <span className={classes.barSub}>{r.sub}</span>}
            </span>
            <span className={classes.barTrack}>
              <span
                className={classes.bar}
                style={{ width: `calc((100% - 64px) * ${r.value / max})`, ["--c" as string]: r.color ?? "var(--s1)" }}
              />
              <span className={`${classes.barValue} tabular`}>{r.valueText}</span>
            </span>
          </>
        );
        const label = [r.label, r.valueText, ...(r.tip ?? [])].join(" · ");
        return (
          <Tooltip
            key={r.id}
            label={(r.tip ?? []).map((t) => <div key={t}>{t}</div>)}
            disabled={!r.tip?.length}
            position="top-start"
            openDelay={120}
          >
            {r.href ? (
              <Link to={r.href} className={classes.barRow} aria-label={label}>
                {body}
              </Link>
            ) : (
              <div className={classes.barRow} tabIndex={0} aria-label={label}>
                {body}
              </div>
            )}
          </Tooltip>
        );
      })}
      {rows.length > limit && (
        <UnstyledButton className={classes.more} onClick={() => setAll((a) => !a)}>
          {all ? he.reports.showLess : he.reports.showAll(rows.length)}
        </UnstyledButton>
      )}
    </div>
  );
}
