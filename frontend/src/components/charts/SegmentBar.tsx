import { Tooltip } from "@mantine/core";
import { Legend } from "./Legend";
import classes from "./Charts.module.css";

export interface Segment {
  key: string;
  name: string;
  value: number;
  color: string; // a CSS var
  darkText?: boolean; // a light fill (yellow) takes near-black text
}

/** One whole split into parts (tall segmented bar): each part prints its count when it fits; the legend names
 *  the parts in block order; hover / focus give name, count and share. */
export function SegmentBar({ parts, tipText }: { parts: Segment[]; tipText: (p: Segment, share: number) => string }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div className={classes.root}>
      <div className={classes.segBar}>
        {shown.map((p) => {
          const share = p.value / total;
          return (
            <Tooltip key={p.key} label={tipText(p, share)}>
              <span
                className={classes.seg}
                style={{ flexGrow: p.value, flexBasis: 0, ["--c" as string]: p.color }}
                data-dark-text={p.darkText || undefined}
                tabIndex={0}
                aria-label={tipText(p, share)}
              >
                {share >= 0.07 ? p.value : ""}
              </span>
            </Tooltip>
          );
        })}
      </div>
      <div style={{ marginTop: 10 }}>
        <Legend items={shown.map((p) => ({ name: p.name, color: p.color }))} kind="rect" />
      </div>
    </div>
  );
}
