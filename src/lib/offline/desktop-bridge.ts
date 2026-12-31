export type DesktopBridgeStatus = {
  present: boolean;
  wrapper: "tauri" | "electron" | "flutter" | null;
  sqlite: boolean;
  skipped: string | null;
};

type DesktopWindow = Window & {
  __TAURI__?: unknown;
  __TAURI_INTERNALS__?: unknown;
  electron?: unknown;
  flutter_inappwebview?: unknown;
  manzumaDesktopSqlite?: { open?: unknown };
};

/** Detects a desktop wrapper. This POS copy has no SQLite/Drift adapter of its own. */
export function detectDesktopBridge(): DesktopBridgeStatus {
  if (typeof window === "undefined") {
    return { present: false, wrapper: null, sqlite: false, skipped: "النافذة غير متاحة." };
  }
  const host = window as DesktopWindow;
  const wrapper = host.__TAURI__ || host.__TAURI_INTERNALS__
    ? "tauri"
    : host.electron
      ? "electron"
      : host.flutter_inappwebview
        ? "flutter"
        : null;
  if (!wrapper) {
    return { present: false, wrapper: null, sqlite: false, skipped: "لا يوجد غلاف سطح مكتب في هذا التشغيل." };
  }
  const sqlite = typeof host.manzumaDesktopSqlite?.open === "function";
  return {
    present: true,
    wrapper,
    sqlite,
    skipped: sqlite ? null : `الغلاف ${wrapper} موجود دون محوّل SQLite/Drift.`,
  };
}
