import { Fragment } from "react";
import type { OrderTemplate } from "../../api";
import { he } from "../../he";
import classes from "./OrderDocument.module.css";
import { type Block, fieldValue, layout } from "./shared";

/**
 * The printable order (A4, RTL). The classification banner sits in the table head and foot,
 * which browsers repeat on every printed page.
 */
export function OrderDocument({
  template,
  title,
  content,
}: {
  template: OrderTemplate;
  title: string;
  content: Record<string, string>;
}) {
  const banner = template.fields.find((f) => f.banner);
  const bannerText = banner ? content[banner.key] : "";
  const blocks = layout(template.fields);
  // the title follows the header details (a leading grid), else opens the document
  const titleAt = blocks[0]?.kind === "grid" ? 1 : 0;
  const Banner = () => (bannerText ? <div className={classes.banner}>{bannerText}</div> : null);

  return (
    <table className={classes.doc}>
      <thead>
        <tr>
          <td>
            <Banner />
          </td>
        </tr>
      </thead>
      <tfoot>
        <tr>
          <td>
            <Banner />
          </td>
        </tr>
      </tfoot>
      <tbody>
        <tr>
          <td className={classes.body}>
            {blocks.map((b, i) => (
              <Fragment key={i}>
                {i === titleAt && <h1 className={classes.title}>{title || he.orders.orderTitle}</h1>}
                <BlockView b={b} content={content} />
              </Fragment>
            ))}
            {titleAt >= blocks.length && <h1 className={classes.title}>{title || he.orders.orderTitle}</h1>}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function BlockView({ b, content }: { b: Block; content: Record<string, string> }) {
  if (b.kind === "grid" || b.kind === "signature") {
    const filled = b.fields.filter((f) => content[f.key]);
    if (!filled.length) return null;
    return (
      <dl className={b.kind === "grid" ? classes.grid : classes.signature}>
        {filled.map((f) => (
          <div key={f.key} className={classes.pair}>
            <dt>{f.label}</dt>
            <dd>{fieldValue(f, content[f.key])}</dd>
          </div>
        ))}
      </dl>
    );
  }
  const v = content[b.field.key];
  if (b.kind === "section")
    return (
      <section className={classes.section}>
        <h2>
          <span className="tabular">{b.n}.</span> {b.field.label}
        </h2>
        <p className={v ? undefined : classes.blank}>{v || "—"}</p>
      </section>
    );
  if (!v) return null;
  return (
    <section className={classes.block}>
      <h3>{b.field.label}</h3>
      <p>{v}</p>
    </section>
  );
}
