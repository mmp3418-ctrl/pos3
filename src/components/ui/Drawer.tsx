"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { iconButton } from "@/components/ui/controls";
import { Icon } from "@/components/ui/Icon";

/** Bottom sheet on phones, side panel from `sm` up. Focus stays inside while it is open. */
export function Drawer({
  title,
  children,
  footer,
  onClose,
}: {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby="drawer-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) {
          onClose();
        }
      }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 h-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-2xl bg-card p-0 text-sm text-ink backdrop:bg-black/45 sm:inset-y-0 sm:start-auto sm:end-0 sm:h-dvh sm:max-h-none sm:w-[34rem] sm:rounded-none"
    >
      <div className="flex max-h-[92dvh] flex-col sm:h-full sm:max-h-none">
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          <h2 id="drawer-title" className="text-base font-semibold">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="إغلاق" className={iconButton}>
            <Icon icon={X} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">{children}</div>
        <footer
          className="border-t border-line px-4 pt-3 sm:px-5"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom, 0px))" }}
        >
          {footer}
        </footer>
      </div>
    </dialog>
  );
}
