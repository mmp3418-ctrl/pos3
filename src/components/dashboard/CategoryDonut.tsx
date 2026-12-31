import { formatCurrency } from "@/lib/format";

const SLICE_COLORS = [100, 70, 48, 30, 18].map(
  (share) => `color-mix(in srgb, var(--chart) ${share}%, var(--surface))`,
);

type CategoryDonutProps = {
  slices: Array<{ name: string; total_minor: number }>;
  currency: string;
  locale: string;
};

export function CategoryDonut({ slices, currency, locale }: CategoryDonutProps) {
  const total = slices.reduce((sum, slice) => sum + slice.total_minor, 0);
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex flex-col gap-6 sm:flex-row sm:items-center xl:flex-col xl:items-stretch">
      <svg viewBox="0 0 140 140" className="mx-auto size-40 shrink-0" role="img" aria-label="المبيعات حسب التصنيف">
        <circle cx="70" cy="70" r={radius} fill="none" stroke="var(--surface-hover)" strokeWidth="10" />
        {total > 0
          ? slices.map((slice, index) => {
              const length = (slice.total_minor / total) * circumference;
              const circle = (
                <circle
                  key={slice.name}
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  stroke={SLICE_COLORS[index % SLICE_COLORS.length]}
                  strokeWidth="10"
                  strokeDasharray={`${length} ${circumference - length}`}
                  strokeDashoffset={-offset}
                  transform="rotate(-90 70 70)"
                />
              );
              offset += length;
              return circle;
            })
          : null}
        <text x="70" y="74" textAnchor="middle" className="fill-foreground text-xs font-semibold tabular-nums">
          {formatCurrency(total, currency, locale)}
        </text>
      </svg>
      <ul className="min-w-0 flex-1 space-y-2 text-sm">
        {slices.length === 0 ? (
          <li className="text-center text-zinc-500">لا توجد مبيعات مصنّفة بعد.</li>
        ) : (
          slices.map((slice, index) => {
            const percent = total > 0 ? Math.round((slice.total_minor / total) * 100) : 0;
            return (
              <li key={slice.name} className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="size-2.5 shrink-0 rounded-[3px]"
                    style={{ backgroundColor: SLICE_COLORS[index % SLICE_COLORS.length] }}
                  />
                  <span className="truncate">{slice.name}</span>
                </span>
                <span className="tabular-nums text-muted">{percent}%</span>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}
