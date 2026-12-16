import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { Legend } from "./Legend";
import { useWidth } from "./useWidth";
import classes from "./Charts.module.css";

export interface TrendSeries {
  name: string;
  color: string; // a CSS var, e.g. "var(--s1)"
  values: number[];
}

const M = { top: 10, right: 14, bottom: 26, left: 34 };

/** Round the top of the y-axis to a clean number and give its ticks. */
function niceTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step) * step;
  const out = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

/**
 * Lines over time (left to right, also in RTL), 2px, one axis. A crosshair snaps to the nearest point and
 * the tooltip lists every series there; arrow keys move it when the chart has focus.
 */
export function TrendChart({
  labels,
  titles,
  series,
  height = 230,
  ariaLabel,
}: {
  labels: string[]; // axis labels
  titles: string[]; // tooltip titles
  series: TrendSeries[];
  height?: number;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = labels.length;
  const ticks = niceTicks(Math.max(0, ...series.flatMap((s) => s.values)));
  const top = ticks[ticks.length - 1];
  const w = Math.max(0, width - M.left - M.right);
  const h = height - M.top - M.bottom;
  const x = (i: number) => M.left + (n <= 1 ? w / 2 : (i / (n - 1)) * w);
  const y = (v: number) => M.top + h - (v / top) * h;
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(w / 56))));

  const nearest = (clientX: number, el: SVGSVGElement) => {
    const px = clientX - el.getBoundingClientRect().left;
    const i = n <= 1 ? 0 : Math.round(((px - M.left) / w) * (n - 1));
    return Math.min(n - 1, Math.max(0, i));
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => setHover(nearest(e.clientX, e.currentTarget));
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowRight") setHover((i) => Math.min(n - 1, (i ?? -1) + 1));
    else if (e.key === "ArrowLeft") setHover((i) => Math.max(0, (i ?? n) - 1));
    else if (e.key === "Escape") setHover(null);
    else return;
    e.preventDefault();
  };

  const tipLeft = hover === null ? 0 : Math.min(Math.max(0, x(hover) + 12), Math.max(0, width - 160));
  return (
    <div className={classes.root}>
      <Legend items={series.map((s) => ({ name: s.name, color: s.color }))} kind="line" />
      <div ref={ref} className={classes.trend} style={{ height, marginTop: 10 }}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={ariaLabel}
            tabIndex={0}
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
            onFocus={() => setHover((i) => i ?? n - 1)}
            onBlur={() => setHover(null)}
            onKeyDown={onKey}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={M.left} x2={M.left + w} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--grid)"} />
                <text x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className={classes.tick}>
                  {t}
                </text>
              </g>
            ))}
            {labels.map((l, i) =>
              // every `every`-th label, and the last one when it is not crowded by the one before
              i % every === 0 || (i === n - 1 && i % every >= every / 2) ? (
                <text key={i} x={x(i)} y={height - 6} textAnchor="middle" className={classes.tick}>
                  {l}
                </text>
              ) : null,
            )}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={M.top} y2={M.top + h} stroke="var(--axis)" />}
            {series.map((s) => (
              <g key={s.name}>
                <path
                  d={s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join("")}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {(hover !== null ? [hover] : [n - 1]).map((i) =>
                  n ? (
                    <circle key={i} cx={x(i)} cy={y(s.values[i])} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                  ) : null,
                )}
              </g>
            ))}
          </svg>
        )}
        {hover !== null && (
          <div className={classes.tip} style={{ left: tipLeft }} role="status">
            <div className={classes.tipTitle}>{titles[hover]}</div>
            {series.map((s) => (
              <div key={s.name} className={classes.tipRow}>
                <span className={classes.keyLine} style={{ background: s.color }} />
                <span className={`${classes.tipValue} tabular`}>{s.values[hover]}</span>
                <span className={classes.tipName}>{s.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
