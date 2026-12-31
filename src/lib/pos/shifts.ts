import type { SupabaseClient } from "@supabase/supabase-js";

import { isMissingColumn } from "@/lib/sales/schema";
import type { Database } from "@/types/database";

export type OpenShiftRow = {
  id: string;
  opened_at: string;
  status: "open" | "closed";
};

type ShiftClient = SupabaseClient<Database>;

export async function loadOpenShift(
  supabase: ShiftClient,
  userId: string,
): Promise<{ shift: OpenShiftRow | null; error: string | null }> {
  const canonical = await supabase
    .from("shifts")
    .select("id, opened_at, status")
    .eq("cashier_id", userId)
    .eq("status", "open")
    .order("opened_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!canonical.error) {
    return { shift: canonical.data, error: null };
  }

  if (!isMissingColumn(canonical.error, "cashier_id")) {
    return { shift: null, error: "تعذر التحقق من حالة الوردية." };
  }

  const find = (column: string) =>
    supabase
      .from("shifts")
      .select("id, opened_at, status")
      .eq(column as "user_id", userId)
      .eq("status", "open")
      .order("opened_at", { ascending: false })
      .limit(1)
      .maybeSingle();
  let fallback = await find("user_id");
  if (fallback.error && isMissingColumn(fallback.error, "user_id")) {
    fallback = await find("opened_by");
  }

  if (fallback.error) {
    return { shift: null, error: "تعذر التحقق من حالة الوردية." };
  }

  return { shift: fallback.data, error: null };
}

export async function openShift(
  supabase: ShiftClient,
  userId: string,
  openingCash: string,
): Promise<{ shift: OpenShiftRow | null; error: string | null }> {
  const canonical = await supabase
    .from("shifts")
    .insert({
      cashier_id: userId,
      status: "open",
      opening_cash: openingCash,
    })
    .select("id, opened_at, status")
    .single();

  if (!canonical.error && canonical.data) {
    return { shift: canonical.data, error: null };
  }

  if (!isMissingColumn(canonical.error, "cashier_id")) {
    const existing = await loadOpenShift(supabase, userId);
    if (existing.shift) {
      return existing;
    }

    return { shift: null, error: "تعذر فتح الوردية. حاول مرة أخرى." };
  }

  const insert = (column: string) =>
    supabase
      .from("shifts")
      .insert({
        [column]: userId,
        status: "open",
        opening_cash: openingCash,
      } as never)
      .select("id, opened_at, status")
      .single();
  let fallback = await insert("user_id");
  if (fallback.error && isMissingColumn(fallback.error, "user_id")) {
    fallback = await insert("opened_by");
  }

  if (!fallback.error && fallback.data) {
    return { shift: fallback.data, error: null };
  }

  const existing = await loadOpenShift(supabase, userId);
  if (existing.shift) {
    return existing;
  }

  return { shift: null, error: "تعذر فتح الوردية. حاول مرة أخرى." };
}
