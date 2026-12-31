"use client";

import { FormEvent, useCallback, useRef, useState } from "react";
import { LockOpen } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { minorToDecimalString, parseMoneyInput } from "@/lib/money";
import { loadOpenShift, openCashierShift } from "@/lib/data/shifts";
import { hasMirror } from "@/lib/offline/mirror";
import { createClient } from "@/lib/supabase/client";
import { useDomainSync } from "@/providers/AppSyncProvider";
import type { Shift } from "@/types/database";

export type OpenShift = Pick<Shift, "id" | "opened_at" | "status">;

type ShiftGateProps = {
  userId: string;
  currencyScale: number;
  initialShift: OpenShift | null;
  onShiftChange: (shift: OpenShift | null) => void;
  onReadyChange?: (ready: boolean) => void;
};

export function ShiftGate({
  userId,
  currencyScale,
  initialShift,
  onShiftChange,
  onReadyChange,
}: ShiftGateProps) {
  const [shift, setShift] = useState<OpenShift | null>(initialShift);
  const known = useRef<OpenShift | null>(initialShift);
  const [openingCash, setOpeningCash] = useState("0");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPending, setIsPending] = useState(false);

  const show = useCallback(
    (next: OpenShift | null) => {
      known.current = next;
      setShift(next);
      onShiftChange(next);
      setIsLoading(false);
      onReadyChange?.(true);
    },
    [onReadyChange, onShiftChange],
  );

  const refreshShift = useCallback(async () => {
    const supabase = createClient();
    if (await hasMirror()) {
      const saved = await loadOpenShift(supabase, userId, { localOnly: true });
      if (!saved.error) {
        show(saved.shift);
      }
    } else if (known.current) {
      show(known.current);
    }
    const { shift: data, error: queryError } = await loadOpenShift(supabase, userId);

    if (queryError) {
      // An unanswered check keeps the shift already known.
      setError(queryError);
      show(known.current);
      return;
    }

    setError(null);
    show(data);
  }, [show, userId]);

  useDomainSync(["shifts"], refreshShift);

  async function handleOpenShift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (isPending) {
      return;
    }

    const openingMinor = parseMoneyInput(openingCash, currencyScale);
    if (openingMinor === null || openingMinor < 0) {
      setError("أدخل رصيد افتتاح صالحًا.");
      return;
    }

    setIsPending(true);
    setError(null);

    try {
      const supabase = createClient();
      const { shift: data, error: insertError } = await openCashierShift(
        supabase,
        userId,
        minorToDecimalString(openingMinor, currencyScale),
      );

      if (insertError || !data) {
        setError(insertError ?? "تعذر فتح الوردية. حاول مرة أخرى.");
        return;
      }

      show(data);
    } catch {
      setError("تعذر فتح الوردية. حاول مرة أخرى.");
    } finally {
      setIsPending(false);
    }
  }

  if (isLoading || shift) {
    return null;
  }

  return (
    <div className="pos-shift-modal fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-zinc-900/40 p-4 pt-[max(1rem,env(safe-area-inset-top))] sm:items-center">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="open-shift-title"
        className="app-card app-overlay my-6 max-h-[min(90dvh,36rem)] w-full max-w-md overflow-y-auto p-6"
      >
        <h2 id="open-shift-title" className="text-base font-semibold text-zinc-900">
          فتح وردية جديدة
        </h2>
        <p className="mt-1.5 text-sm text-zinc-500">
          أدخل النقد الموجود في الدرج لبدء البيع.
        </p>

        <form className="mt-5 space-y-4" onSubmit={handleOpenShift} noValidate>
          <div className="space-y-2">
            <label htmlFor="opening-cash" className="block text-sm font-medium">
              رصيد الافتتاح
            </label>
            <input
              id="opening-cash"
              inputMode="decimal"
              dir="ltr"
              value={openingCash}
              onChange={(event) => setOpeningCash(event.target.value)}
              className="app-field"
            />
          </div>

          {error ? (
            <p role="alert" className="text-sm text-foreground font-medium">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={isPending}
            className="btn-primary w-full"
          >
            <Icon icon={LockOpen} />
            {isPending ? "جارٍ فتح الوردية..." : "فتح الوردية"}
          </button>
        </form>
      </section>
    </div>
  );
}
