/** The MABAT mark: a disc half day, half night. */
export function BrandMark({ size }: { size: number }) {
  return (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        flex: "none",
        borderRadius: "50%",
        background: "conic-gradient(from 180deg, #2b3478 0 50%, #f5d48c 0)",
        boxShadow: "inset 0 0 0 2px #eef0fb",
        display: "inline-block",
      }}
    />
  );
}
