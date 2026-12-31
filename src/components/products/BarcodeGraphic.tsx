"use client";

import { useMemo } from "react";

import { buildCode128Bars, canEncodeCode128 } from "@/lib/barcode/code128";
import { buildEan13Bars, normalizeEan13 } from "@/lib/barcode/ean13";
import { buildQrMatrix } from "@/lib/barcode/qr";

export type BarcodeFormat = "code128" | "ean13" | "qr";

type BarcodeGraphicProps = {
  value: string;
  format: BarcodeFormat;
  className?: string;
};

function LinearSvg({
  value,
  bars,
  width,
}: {
  value: string;
  bars: Array<{ x: number; width: number }>;
  width: number;
}) {
  return (
    <svg
      role="img"
      aria-label={value}
      viewBox={`0 0 ${width} 40`}
      className="barcode-graphic h-12 w-full"
    >
      {bars.map((bar, index) => (
        <rect
          key={`${bar.x}-${index}`}
          x={bar.x}
          y={0}
          width={bar.width}
          height={40}
          fill="#000000"
        />
      ))}
    </svg>
  );
}

export function BarcodeGraphic({ value, format, className }: BarcodeGraphicProps) {
  const encoded = useMemo(() => {
    if (format === "qr") {
      return { kind: "qr" as const, matrix: buildQrMatrix(value) };
    }

    if (format === "ean13") {
      const ean = buildEan13Bars(value);
      return { kind: "linear" as const, bars: ean.bars, width: ean.width, label: ean.value };
    }

    const payload = canEncodeCode128(value) ? value : normalizeEan13(value).value;
    const code128 = buildCode128Bars(payload);
    return {
      kind: "linear" as const,
      bars: code128?.bars ?? [],
      width: code128?.width ?? 0,
      label: payload,
    };
  }, [format, value]);

  if (encoded.kind === "qr") {
    if (!encoded.matrix) {
      return (
        <p dir="ltr" className={`text-sm ${className ?? ""}`}>
          {value}
        </p>
      );
    }

    const size = encoded.matrix.length;
    return (
      <svg
        role="img"
        aria-label={value}
        viewBox={`0 0 ${size} ${size}`}
        className={`barcode-graphic mx-auto size-24 ${className ?? ""}`}
      >
        {encoded.matrix.flatMap((row, rowIndex) =>
          row.map((dark, colIndex) =>
            dark ? (
              <rect
                key={`${rowIndex}-${colIndex}`}
                x={colIndex}
                y={rowIndex}
                width={1}
                height={1}
                fill="#000000"
              />
            ) : null,
          ),
        )}
      </svg>
    );
  }

  if (encoded.bars.length === 0) {
    return (
      <p dir="ltr" className={`text-sm ${className ?? ""}`}>
        {value}
      </p>
    );
  }

  return (
    <div className={className}>
      <LinearSvg value={encoded.label} bars={encoded.bars} width={encoded.width} />
    </div>
  );
}

export function barcodeDisplayValue(value: string, format: BarcodeFormat): string {
  if (format === "ean13") {
    return normalizeEan13(value).value;
  }
  return value;
}
