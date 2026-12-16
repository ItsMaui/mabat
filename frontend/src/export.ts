import writeExcelFile from "write-excel-file/universal-single-thread";
import { localParts } from "./format";

/** A column of an Excel export: header (Hebrew) and the cell value of a row. Dates and times are
 *  formatted text (Israel time, DD/MM/YYYY HH:MM) so the sheet reads like the screen. */
export interface XCol<T> {
  header: string;
  value: (row: T) => string | number | null | undefined;
  width?: number; // characters
}

/** Build an .xlsx in the browser (no server, no network) and download it: one RTL sheet, bold header. */
export async function exportXlsx<T>(name: string, cols: XCol<T>[], rows: T[]) {
  const header = cols.map((c) => ({ value: c.header, fontWeight: "bold" as const, backgroundColor: "#E6E9F2" }));
  const data = rows.map((r) =>
    cols.map((c) => {
      const v = c.value(r);
      if (v === null || v === undefined || v === "") return null;
      return typeof v === "number" ? { value: v, type: Number } : { value: String(v), type: String };
    }),
  );
  const widths = cols.map((c, i) => ({
    width: c.width ?? Math.min(48, Math.max(c.header.length + 2, ...data.map((row) => String(row[i]?.value ?? "").length + 2), 8)),
  }));
  const blob = await writeExcelFile([header, ...data], { rightToLeft: true, columns: widths, sheet: name.slice(0, 31) }).toBlob();
  const { date } = localParts(new Date());
  const [y, m, d] = date.split("-");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name} ${d}-${m}-${y}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
