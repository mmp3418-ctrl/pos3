import { formatCurrency } from "@/lib/format";

type RevenueChartProps = {
  series: Array<{ label: string; total_minor: number }>;
  currency: string;
  locale: string;
};

export function RevenueChart({ series, currency, locale }: RevenueChartProps) {
  const width = 640;
  const height = 220;
  const padX = 8;
  const padY = 16;
  const plotWidth = width - padX * 2;
  const plotHeight = height - padY * 2;
  const max = Math.max(...series.map((point) => point.total_minor), 0);
  const scaleMax = max > 0 ? max : 1;
  const coords = series.map((point, index) => {
    const x =
      series.length <= 1
        ? width / 2
        : padX + (index / (series.length - 1)) * plotWidth;
    const y = padY + plotHeight - (point.total_minor / scaleMax) * plotHeight;
    return { ...point, x, y };
  });
  const line = coords.map((point) => `${point.x},${point.y}`).join(" ");
  const area = `${padX},${height - padY} ${line} ${width - padX},${height - padY}`;
  const ticks = [0, 0.5, 1];

  return (
    <div className="space-y-4">
      <div className="relative">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="h-56 w-full rtl:-scale-x-100"
          role="img"
          aria-label="الإيرادات"
        >
          {ticks.map((tick) => {
            const y = padY + plotHeight - tick * plotHeight;
            return (
              <line
                key={tick}
                x1={padX}
                x2={width - padX}
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeWidth="1"
                strokeDasharray={tick === 0 ? undefined : "4 4"}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          {max > 0 ? (
            <>
              <polygon points={area} fill="var(--chart)" fillOpacity="0.06" />
              <polyline
                fill="none"
                stroke="var(--chart)"
                strokeWidth="1.75"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                points={line}
              />
            </>
          ) : null}
        </svg>
        {max > 0 ? null : (
          <p className="absolute inset-0 flex items-center justify-center text-sm">
            <span className="bg-white px-3 py-1 text-zinc-500">لا توجد إيرادات في هذه الفترة.</span>
          </p>
        )}
      </div>
      <div className="flex justify-between gap-2 text-sm text-zinc-500">
        <span>{series[0]?.label ?? "—"}</span>
        <span className="tabular-nums font-medium text-zinc-900">
          {formatCurrency(series.at(-1)?.total_minor ?? 0, currency, locale)}
        </span>
        <span>{series.at(-1)?.label ?? "—"}</span>
      </div>
      {max > 0 ? (
        <p className="sr-only">أعلى قيمة {formatCurrency(max, currency, locale)}</p>
      ) : null}
    </div>
  );
}
