"use client";

import type { CategorySlice } from "@/lib/dashboard";
import { formatLyd } from "@/lib/money";

const TONES = ["#111827", "#374151", "#6b7280", "#9ca3af", "#d1d5db"];

export function DonutChart({ slices }: { slices: CategorySlice[] }) {
  const size = 168;
  const radius = 58;
  const stroke = 18;
  const center = size / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const total = slices.reduce((sum, slice) => sum + slice.total, 0);

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={center} cy={center} r={radius} fill="none" stroke="#e5e7eb" strokeWidth={stroke} />
        {slices.map((slice, index) => {
          const length = (slice.percent / 100) * circumference;
          const circle = (
            <circle
              key={slice.name}
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke={TONES[index % TONES.length]}
              strokeWidth={stroke}
              strokeDasharray={`${length} ${circumference - length}`}
              strokeDashoffset={-offset}
              transform={`rotate(-90 ${center} ${center})`}
            />
          );
          offset += length;
          return circle;
        })}
        <text x={center} y={center - 6} textAnchor="middle" className="fill-ink text-sm font-semibold">
          {slices.length ? `${slices[0]?.percent ?? 0}%` : "0%"}
        </text>
        <text x={center} y={center + 12} textAnchor="middle" className="fill-muted text-[11px]">
          {slices[0]?.name ?? "لا بيانات"}
        </text>
      </svg>
      <ul className="w-full space-y-2 text-sm">
        {slices.length === 0 ? (
          <li className="text-muted">لا توجد مبيعات في هذه الفترة.</li>
        ) : (
          slices.map((slice, index) => (
            <li key={slice.name} className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: TONES[index % TONES.length] }} />
                <span className="truncate">{slice.name}</span>
              </span>
              <span className="shrink-0 tabular-nums text-muted">
                {slice.percent}% · {formatLyd(slice.total)}
              </span>
            </li>
          ))
        )}
      </ul>
      <span className="sr-only">إجمالي الفئات {formatLyd(total)}</span>
    </div>
  );
}
