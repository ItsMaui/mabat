import classes from "./Charts.module.css";

/** Legend: a line key for lines, a rect for bars; names in text ink, never the series color. */
export function Legend({ items, kind }: { items: { name: string; color: string }[]; kind: "line" | "rect" }) {
  return (
    <div className={classes.legend}>
      {items.map((i) => (
        <span key={i.name} className={classes.legendItem}>
          <span className={kind === "line" ? classes.keyLine : classes.keyRect} style={{ background: i.color }} />
          {i.name}
        </span>
      ))}
    </div>
  );
}
