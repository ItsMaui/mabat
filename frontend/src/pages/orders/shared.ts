import type { Order, OrderField, OrderTemplate } from "../../api";
import { fmtDay } from "../../format";

export const isShort = (f: OrderField) => f.type === "text" || f.type === "date" || f.type === "select";

export const fieldValue = (f: OrderField, v: string | undefined) =>
  !v ? "" : f.type === "date" && /^\d{4}-\d\d-\d\d$/.test(v) ? fmtDay(v) : v;

/** The order's classification (the template's banner field), if any. */
export function bannerOf(t: OrderTemplate | undefined, o: Pick<Order, "content">): string | null {
  const f = t?.fields.find((x) => x.banner);
  return f ? o.content[f.key] || null : null;
}

/** First date field's value: the order's date. */
export function dateOf(t: OrderTemplate | undefined, o: Pick<Order, "content">): string | null {
  const f = t?.fields.find((x) => x.type === "date");
  return f ? o.content[f.key] || null : null;
}

/**
 * Layout blocks of the document, in template order:
 * consecutive short fields form a details grid; sections are numbered; long text is a labelled block;
 * short fields after the last long field are the signature.
 */
export type Block =
  | { kind: "grid"; fields: OrderField[] }
  | { kind: "section"; field: OrderField; n: number }
  | { kind: "text"; field: OrderField }
  | { kind: "signature"; fields: OrderField[] };

export function layout(fields: OrderField[]): Block[] {
  const body = fields.filter((f) => !f.banner);
  const lastLong = body.map((f) => !isShort(f)).lastIndexOf(true);
  const blocks: Block[] = [];
  let n = 0;
  body.forEach((f, i) => {
    if (isShort(f)) {
      const kind = lastLong >= 0 && i > lastLong ? "signature" : "grid";
      const prev = blocks.at(-1);
      if (prev && prev.kind === kind) prev.fields.push(f);
      else blocks.push({ kind, fields: [f] });
    } else if (f.type === "section") blocks.push({ kind: "section", field: f, n: ++n });
    else blocks.push({ kind: "text", field: f });
  });
  return blocks;
}
