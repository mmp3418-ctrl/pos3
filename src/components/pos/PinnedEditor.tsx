"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";

import { PinToggle } from "@/components/pos/PinToggle";
import { Icon } from "@/components/ui/Icon";
import { PINNED_LIMIT, type PinnedRef } from "@/lib/pos/pinned-items";
import type { PosProduct } from "@/lib/pos/types";

type PinnedEditorProps = {
  open: boolean;
  products: PosProduct[];
  items: PinnedRef[];
  notice: string | null;
  onClose: () => void;
  onToggle: (productId: string) => void;
  onMove: (productId: string, direction: -1 | 1) => void;
};

export function PinnedEditor({
  open,
  products,
  items,
  notice,
  onClose,
  onToggle,
  onMove,
}: PinnedEditorProps) {
  const [search, setSearch] = useState("");
  const byId = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const pinnedIds = useMemo(() => new Set(items.map((item) => item.product_id)), [items]);
  const query = search.trim().toLowerCase();
  const visible = products.filter((product) => !query || product.name.toLowerCase().includes(query));

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onClose();
        }
      }}
    >
      <button type="button" aria-label="إغلاق تعديل المثبتات" className="absolute inset-0 bg-zinc-900/40" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pinned-editor-title"
        className="app-overlay absolute inset-x-0 bottom-0 flex max-h-[92dvh] flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] md:inset-y-8 md:start-auto md:end-8 md:w-[min(32rem,92vw)] md:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-zinc-200/80 px-4 py-3">
          <div>
            <h2 id="pinned-editor-title" className="text-base font-semibold text-zinc-900">
              تعديل المثبتات
            </h2>
            <p className="mt-1 text-sm text-zinc-600">
              {items.length} من {PINNED_LIMIT} أصناف مثبتة. السعر والمخزون يُقرآن من الكتالوج.
            </p>
          </div>
          <button type="button" onClick={onClose} className="btn-icon" aria-label="إغلاق">
            <Icon icon={X} />
          </button>
        </div>

        {notice ? (
          <p role="status" className="border-b border-zinc-200/80 px-4 py-2 text-sm font-medium text-zinc-900">
            {notice}
          </p>
        ) : null}

        <div className="space-y-3 overflow-y-auto p-4">
          {items.length === 0 ? (
            <p className="text-sm text-zinc-600">لا توجد أصناف مثبتة بعد. اختر صنفًا من القائمة.</p>
          ) : (
            <ul className="space-y-2">
              {items.map((item, index) => {
                const product = byId.get(item.product_id);
                const name = product?.name ?? "صنف غير متاح";
                return (
                  <li key={item.product_id} className="flex items-center gap-2 rounded-xl border border-zinc-200/80 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate font-medium text-zinc-900">{name}</span>
                    <button
                      type="button"
                      className="btn-icon size-10 min-h-10"
                      disabled={index === 0}
                      aria-label={`تحريك لأعلى: ${name}`}
                      onClick={() => onMove(item.product_id, -1)}
                    >
                      <Icon icon={ChevronUp} size="sm" />
                    </button>
                    <button
                      type="button"
                      className="btn-icon size-10 min-h-10"
                      disabled={index === items.length - 1}
                      aria-label={`تحريك لأسفل: ${name}`}
                      onClick={() => onMove(item.product_id, 1)}
                    >
                      <Icon icon={ChevronDown} size="sm" />
                    </button>
                    <PinToggle pinned name={name} onToggle={() => onToggle(item.product_id)} />
                  </li>
                );
              })}
            </ul>
          )}

          <div className="relative">
            <label htmlFor="pinned-editor-search" className="sr-only">
              بحث في الأصناف
            </label>
            <Icon icon={Search} size="sm" className="field-icon" />
            <input
              id="pinned-editor-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="app-field ps-10"
              placeholder="ابحث لتثبيت صنف"
            />
          </div>

          <ul className="space-y-2">
            {visible.map((product) => (
              <li key={product.id} className="flex items-center gap-2 rounded-xl border border-zinc-200/80 px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-zinc-900">{product.name}</span>
                <PinToggle
                  pinned={pinnedIds.has(product.id)}
                  name={product.name}
                  onToggle={() => onToggle(product.id)}
                />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
