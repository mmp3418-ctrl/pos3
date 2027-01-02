"use client";

import { X } from "lucide-react";
import type { ReactNode } from "react";

import { iconButton } from "@/components/ui/controls";
import { Icon } from "@/components/ui/Icon";

export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-4 sm:items-center">
      <button type="button" className="absolute inset-0 cursor-default" aria-label="إغلاق" onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        className="relative max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-card p-6"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="modal-title" className="text-lg font-semibold text-ink">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className={iconButton}
          >
            <Icon icon={X} />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </section>
    </div>
  );
}
