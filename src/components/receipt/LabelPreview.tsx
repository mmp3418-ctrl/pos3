import { LABEL_SAMPLE } from "@/lib/escpos";

/** Code 39 element widths (wide = 1) for the characters in the sample label. */
const CODE39: Record<string, string> = {
  "0": "000110100",
  "7": "000100101",
  "*": "010010100",
};

function barcodeBars(code: string): { bars: Array<{ x: number; width: number }>; width: number } {
  const bars: Array<{ x: number; width: number }> = [];
  let x = 0;
  for (const char of `*${code}*`) {
    [...(CODE39[char] ?? "")].forEach((wide, index) => {
      const width = wide === "1" ? 3 : 1;
      if (index % 2 === 0) {
        bars.push({ x, width });
      }
      x += width;
    });
    x += 1;
  }
  return { bars, width: x - 1 };
}

export function LabelPreview({ paperMm }: { paperMm: 80 | 58 }) {
  const { bars, width } = barcodeBars(LABEL_SAMPLE.code);
  return (
    <article
      className="receipt-preview bg-white text-center text-ink"
      data-paper={`${paperMm}mm`}
      style={{ width: paperMm === 58 ? 220 : 302, maxWidth: "100%", padding: "10px 8px" }}
    >
      <p className="text-sm font-bold">{LABEL_SAMPLE.title}</p>
      <svg
        viewBox={`0 0 ${width} 24`}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        role="img"
        aria-label={`باركود ${LABEL_SAMPLE.code}`}
        className="mx-auto mt-2 h-14 w-4/5"
      >
        {bars.map((bar) => (
          <rect key={bar.x} x={bar.x} y={0} width={bar.width} height={24} fill="#000" />
        ))}
      </svg>
      <p className="mt-1 text-xs tabular-nums">{LABEL_SAMPLE.code}</p>
    </article>
  );
}
