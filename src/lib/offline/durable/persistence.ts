import { isSchemaDetached } from "@/lib/supabase/disconnected";

export const PERSISTENCE_EVENT = "manzuma.storage-persistence.changed";
export const PERSISTED_LABEL = "محمي ضد الحذف التلقائي";
export const TEMPORARY_LABEL = "تخزين مؤقت حسب المتصفح";

export type StoragePlatform = "ios" | "safari" | "other";

export type StoragePersistenceStatus = "persisted" | "best-effort" | "unsupported";

export type PersistenceState = {
  supported: boolean;
  persisted: boolean;
  status: StoragePersistenceStatus;
  platform: StoragePlatform;
  installed: boolean;
};

export function storagePersistenceStatus(state?: Pick<PersistenceState, "supported" | "persisted"> | null): StoragePersistenceStatus {
  if (!state?.supported) {
    return "unsupported";
  }
  return state.persisted ? "persisted" : "best-effort";
}

type StorageApi = { persist?: () => Promise<boolean>; persisted?: () => Promise<boolean> };

export function detectPlatform(userAgent: string, maxTouchPoints = 0): StoragePlatform {
  // iPadOS introduces itself as a Mac.
  if (/iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1)) {
    return "ios";
  }
  return /Safari/i.test(userAgent) && !/Chrome|Chromium|CriOS|Edg|OPR|Android/i.test(userAgent) ? "safari" : "other";
}

export function persistenceLabel(state: Pick<PersistenceState, "persisted">): string {
  return state.persisted ? PERSISTED_LABEL : TEMPORARY_LABEL;
}

export function persistenceHint(state: PersistenceState): string {
  if (state.persisted) {
    return "وافق المتصفح على إبقاء العمليات المعلّقة محفوظة حتى عند امتلاء مساحة الجهاز.";
  }
  if (state.platform === "ios" && !state.installed) {
    return "قد يحذف Safari بيانات الموقع بعد 7 أيام دون استخدام. زامن عملياتك أولًا، ثم أضف التطبيق إلى الشاشة الرئيسية من زر المشاركة ← «إضافة إلى الشاشة الرئيسية» لحفظ أطول.";
  }
  if (state.platform === "safari" && !state.installed) {
    return "قد يحذف Safari بيانات الموقع بعد 7 أيام دون استخدام. أضف التطبيق إلى Dock من قائمة «ملف» لحفظ أطول.";
  }
  if (!state.supported) {
    return "هذا المتصفح لا يتيح طلب الحماية. زامن العمليات أولًا بأول أو صدّر نسخة منها.";
  }
  return state.installed
    ? "قد يحذف المتصفح البيانات عند امتلاء المساحة. زامن العمليات أولًا بأول."
    : "قد يحذف المتصفح البيانات عند امتلاء المساحة. تثبيت التطبيق يزيد فرصة منح الحماية.";
}

/** Asks for protection and reads back what the browser decided. */
export async function askPersistence(storage: StorageApi | undefined, ask = true): Promise<{ supported: boolean; persisted: boolean }> {
  if (typeof storage?.persist !== "function" && typeof storage?.persisted !== "function") {
    return { supported: false, persisted: false };
  }
  let granted = false;
  if (ask) {
    try {
      granted = (await storage.persist?.()) === true;
    } catch (error) {
      console.warn("persistent storage request failed", error);
    }
  }
  try {
    const persisted = await storage.persisted?.();
    return { supported: true, persisted: typeof persisted === "boolean" ? persisted : granted };
  } catch (error) {
    console.warn("persistent storage state unavailable", error);
    return { supported: true, persisted: granted };
  }
}

let current: PersistenceState | null = null;
let asking: Promise<PersistenceState> | null = null;
let asked = false;

function publish(result: { supported: boolean; persisted: boolean }): PersistenceState {
  const nav = navigator as Navigator & { standalone?: boolean };
  current = {
    ...result,
    status: storagePersistenceStatus(result),
    platform: detectPlatform(nav.userAgent ?? "", nav.maxTouchPoints ?? 0),
    installed: nav.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches === true,
  };
  window.dispatchEvent(new Event(PERSISTENCE_EVENT));
  return current;
}

/**
 * Requests durable storage. Never awaited by callers that save work, since
 * some browsers wait for the user to answer a prompt.
 */
export function requestPersistentStorage(manual = false): Promise<PersistenceState> {
  if (typeof window === "undefined" || isSchemaDetached()) {
    return Promise.resolve({
      supported: false,
      persisted: false,
      status: "unsupported",
      platform: "other",
      installed: false,
    });
  }
  // Firefox prompts on every request, so automatic ones ask once per visit.
  const prompts = /Firefox\//i.test(navigator.userAgent ?? "");
  const ask = manual || !prompts || !asked;
  if (asking) {
    return asking;
  }
  asked = true;
  asking = askPersistence(navigator.storage, ask)
    .then(publish)
    .finally(() => {
      asking = null;
    });
  return asking;
}

export async function readPersistence(): Promise<PersistenceState> {
  return current ?? publish(await askPersistence(navigator.storage, false));
}

/** Last known persistence status after boot or a persist request. */
export function readStoragePersistenceStatus(): StoragePersistenceStatus {
  return current?.status ?? "unsupported";
}

export function subscribePersistence(listener: () => void): () => void {
  window.addEventListener(PERSISTENCE_EVENT, listener);
  return () => window.removeEventListener(PERSISTENCE_EVENT, listener);
}
