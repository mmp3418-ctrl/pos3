import type { DualWriteResult } from "@/lib/dual-write-settings";

export type SetupResult =
  | { ok: true; saved: DualWriteResult }
  | { ok: false; error: string; step: "logo" | "done" | null };

export type ResetResponse = {
  ok: boolean;
  error?: string;
  code?: "migration_missing";
};
