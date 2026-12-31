"use client";

import { instanceScoped } from "@/lib/instance";
import { useCallback, useState } from "react";
import { AppLink as Link } from "@/components/layout/AppLink";
import { PackageMinus, X } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { readerFor } from "@/lib/offline/reader";
import { enabledRoutesOf, isPathEnabled } from "@/lib/settings/enabled-routes";
import { createClient } from "@/lib/supabase/client";
import { useAppSync, useDomainSync } from "@/providers/AppSyncProvider";

const DISMISS_KEY = instanceScoped("manzuma.low-stock-dismissed");

function readDismissed(): number | null {
  const raw = window.sessionStorage.getItem(DISMISS_KEY);
  return raw === null ? null : Number(raw);
}

function ActiveLowStockBanner({ threshold, pathname }: { threshold: number; pathname: string }) {
  const [count, setCount] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);

  const load = useCallback(async () => {
    const result = await (await readerFor(createClient(), ["products"]))
      .from("products")
      .select("id", { count: "exact", head: true })
      .eq("is_active", true)
      .lte("stock_qty", threshold);
    if (result.error) {
      console.warn("low stock count unavailable", result.error.code);
      return;
    }
    setDismissed(readDismissed());
    setCount(result.count ?? 0);
  }, [threshold]);

  useDomainSync(["products", "sales", "purchases"], load);

  if (count === 0 || dismissed === count || (pathname !== "/" && pathname !== "/products")) {
    return null;
  }

  return (
    <div
      role="status"
      className="no-print mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-surface px-4 py-2"
    >
      <Icon icon={PackageMinus} className="text-primary" />
      <p className="min-w-40 flex-1">
        أصناف وصلت إلى حد المخزون المنخفض: <span className="font-semibold tabular-nums">{count}</span>
      </p>
      <Link href="/products?stock=low" className="btn-ghost btn-row text-primary">
        عرض الأصناف
      </Link>
      <button
        type="button"
        aria-label="إخفاء تنبيه المخزون"
        className="btn-icon"
        onClick={() => {
          window.sessionStorage.setItem(DISMISS_KEY, String(count));
          setDismissed(count);
        }}
      >
        <Icon icon={X} size="sm" />
      </button>
    </div>
  );
}

export function LowStockBanner({ pathname }: { pathname: string }) {
  const { storeSettings } = useAppSync();
  if (
    !storeSettings.low_stock_alert_enabled ||
    !isPathEnabled("/products", enabledRoutesOf(storeSettings.enabled_routes))
  ) {
    return null;
  }
  return <ActiveLowStockBanner threshold={storeSettings.low_stock_threshold} pathname={pathname} />;
}
