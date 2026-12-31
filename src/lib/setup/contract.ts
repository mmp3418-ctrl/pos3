import type { DualWriteResult } from "@/lib/dual-write-settings";

export type SetupResult =
  | { ok: true; saved: DualWriteResult }
  | { ok: false; error: string; step: "logo" | "done" | null };

