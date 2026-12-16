import { UnstyledButton } from "@mantine/core";
import type { LuxuryItem } from "../../api";
import type { SummaryContext } from "../../components/entity/EntityPage";
import { he } from "../../he";
import classes from "./LuxurySummary.module.css";

interface Named {
  id: string;
  name: string;
}

/** Distinct values with their names, by count (most first), then name. */
function tally(rows: LuxuryItem[], id: (r: LuxuryItem) => string, name: (r: LuxuryItem) => string) {
  const m = new Map<string, Named & { n: number }>();
  for (const r of rows) {
    const k = id(r);
    const e = m.get(k) ?? { id: k, name: name(r), n: 0 };
    e.n += 1;
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "he"));
}

/**
 * Overview above the luxury items list: how many active items per platform, and per responsible unit by platform.
 * A click filters the list (platform, unit, or both from a cell); clicking the selection again clears it.
 */
export function LuxurySummary({ rows, filters, setFilters }: SummaryContext<LuxuryItem>) {
  if (!rows.length) return <div className={classes.panel}><div className={classes.empty}>{he.luxury.none}</div></div>;

  const platforms = tally(rows, (r) => r.platform_id, (r) => r.platform_name);
  const units = tally(rows, (r) => r.unit_id, (r) => r.unit_name);
  const count = (unit: string, platform: string) =>
    rows.filter((r) => r.unit_id === unit && r.platform_id === platform).length;
  const max = Math.max(...platforms.map((p) => p.n));
  const fp = filters.platform ?? null;
  const fu = filters.unit ?? null;
  const pick = (platform: string | null, unit: string | null) =>
    setFilters(platform === fp && unit === fu ? { platform: null, unit: null } : { platform, unit });

  return (
    <section className={classes.panel} aria-label={he.luxury.summary}>
      <div className={classes.tiles}>
        <UnstyledButton
          className={`${classes.tile} ${classes.total}`}
          data-on={(!fp && !fu) || undefined}
          onClick={() => setFilters({ platform: null, unit: null })}
          title={he.luxury.clear}
        >
          <span className={classes.label}>{he.luxury.total}</span>
          <span className={`${classes.big} tabular`}>{rows.length}</span>
        </UnstyledButton>
        {platforms.map((p) => (
          <UnstyledButton
            key={p.id}
            className={classes.tile}
            data-on={(fp === p.id && !fu) || undefined}
            onClick={() => pick(p.id, null)}
            title={he.luxury.filterHint}
          >
            <span className={classes.label}>{p.name}</span>
            <span className={`${classes.big} tabular`}>{p.n}</span>
            <span className={classes.bar}>
              <span style={{ inlineSize: `${(p.n / max) * 100}%` }} />
            </span>
          </UnstyledButton>
        ))}
      </div>

      <div className={classes.matrixWrap}>
        <table className={classes.matrix}>
          <thead>
            <tr>
              <th className={classes.corner}>{he.luxury.byUnit}</th>
              {platforms.map((p) => (
                <th key={p.id} data-on={fp === p.id || undefined}>
                  {p.name}
                </th>
              ))}
              <th className={classes.sum}>{he.luxury.total}</th>
            </tr>
          </thead>
          <tbody>
            {units.map((u) => (
              <tr key={u.id} data-on={fu === u.id || undefined}>
                <th>
                  <UnstyledButton className={classes.rowBtn} onClick={() => pick(null, u.id)} title={he.luxury.filterHint}>
                    {u.name}
                  </UnstyledButton>
                </th>
                {platforms.map((p) => {
                  const n = count(u.id, p.id);
                  return (
                    <td key={p.id} data-on={(fp === p.id && fu === u.id) || undefined}>
                      {n ? (
                        <UnstyledButton className={`${classes.cell} tabular`} onClick={() => pick(p.id, u.id)}>
                          {n}
                        </UnstyledButton>
                      ) : (
                        <span className={classes.zero}>·</span>
                      )}
                    </td>
                  );
                })}
                <td className={classes.sum}>
                  <span className="tabular">{u.n}</span>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>{he.luxury.total}</th>
              {platforms.map((p) => (
                <td key={p.id}>
                  <span className="tabular">{p.n}</span>
                </td>
              ))}
              <td className={classes.sum}>
                <span className="tabular">{rows.length}</span>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
