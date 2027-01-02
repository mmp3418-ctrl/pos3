"use client";

import { useState } from "react";

import type { SeriesPoint } from "@/lib/dashboard";
import { formatLyd } from "@/lib/money";

export function AreaChart({
  points,
  mode,
}: {
  points: SeriesPoint[];
  mode: "revenue" | "orders";
}) {
  const [active, setActive] = useState<number | null>(null);
  if (points.length === 0) {
    return <p className="py-16 text-center text-sm text-muted">لا توجد بيانات في هذه الفترة.</p>;
  }
  const width = 640;
  const height = 220;
  const padX = 12;
  const padY = 16;
  const max = Math.max(...points.map((point) => point.value), 1);
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const coords = points.map((point, index) => {
    const x = padX + (points.length === 1 ? innerW / 2 : (index / (points.length - 1)) * innerW);
    const y = padY + innerH - (point.value / max) * innerH;
    return { ...point, x, y };
  });
  const line = coords.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`).join(" ");
  const area = `${line} L ${coords[coords.length - 1]?.x ?? padX} ${height - padY} L ${coords[0]?.x ?? padX} ${height - padY} Z`;
  const current = active !== null ? coords[active] : null;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-56 w-full"
        role="img"
        aria-label={mode === "orders" ? "الطلبات" : "الإيرادات"}
        onMouseLeave={() => setActive(null)}
      >
        <path d={area} fill="#111827" fillOpacity="0.08" />
        <path d={line} fill="none" stroke="#111827" strokeWidth="2" />
        {coords.map((point, index) => (
          <rect
            key={point.key}
            x={point.x - innerW / Math.max(points.length, 1) / 2}
            y={0}
            width={Math.max(8, innerW / Math.max(points.length, 1))}
            height={height}
            fill="transparent"
            onMouseEnter={() => setActive(index)}
          />
        ))}
        {current ? <circle cx={current.x} cy={current.y} r="4" fill="#111827" /> : null}
      </svg>
      {current ? (
        <div className="pointer-events-none absolute top-2 start-2 rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink shadow-sm">
          <p className="text-muted">{current.label}</p>
          <p className="mt-0.5 font-semibold tabular-nums">
            {mode === "orders" ? `${current.value} طلب` : formatLyd(current.value)}
          </p>
        </div>
      ) : null}
    </div>
  );
}
