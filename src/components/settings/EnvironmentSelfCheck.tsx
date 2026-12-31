"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { RefreshCw } from "lucide-react";

import { defaultPrintFormat } from "@/components/print/PrintPreview";
import { SettingsFeedback, SettingsSection } from "@/components/settings/SettingsSection";
import { Icon } from "@/components/ui/Icon";
import { HARDWARE_CHANGE_EVENT } from "@/lib/hardware/storage";
import { kvGet, kvSet } from "@/lib/offline-db";
import { isOnline } from "@/lib/offline/connectivity";
import { countUnsynced } from "@/lib/offline/reconnect-sync";

type HealthState = {
  supabaseReady: boolean;
  dataAccessReady: boolean;
  bucketReady: boolean;
  bucketMessage: string;
  databaseReachable: boolean;
  latencyMs: number | null;
  setupReady: boolean;
  snapshotsReady: boolean;
  loginReady: boolean;
  loginRpc: string | null;
  loginDiagnostic: string | null;
  environment: "production" | "development";
};

type DeviceState = { online: boolean; storage: boolean; secure: boolean; unsynced: number };

function subscribePrintMode(onStoreChange: () => void) {
  window.addEventListener(HARDWARE_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener(HARDWARE_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStoreChange);
  };
}

async function checkDevice(): Promise<DeviceState> {
  const probe = Date.now();
  const storage = (await kvSet("health.probe", probe)) && (await kvGet<number>("health.probe")) === probe;
  return {
    online: isOnline(),
    storage,
    secure: window.isSecureContext,
    unsynced: await countUnsynced().catch((cause: unknown) => {
      console.warn("counting unsynced operations failed", cause);
      return 0;
    }),
  };
}

async function checkServer(): Promise<HealthState> {
  const response = await fetch("/api/settings/health", {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await response.json()) as HealthState & { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? "تعذر فحص حالة النظام.");
  }
  return body;
}

function checkAll() {
  return Promise.allSettled([checkServer(), checkDevice()]);
}

export function EnvironmentSelfCheck() {
  const [health, setHealth] = useState<HealthState | null>(null);
  const [device, setDevice] = useState<DeviceState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(true);
  const printMode = useSyncExternalStore(subscribePrintMode, defaultPrintFormat, () => "thermal");

  const show = useCallback(([server, local]: Awaited<ReturnType<typeof checkAll>>) => {
    setDevice(local.status === "fulfilled" ? local.value : null);
    if (server.status === "fulfilled") {
      setHealth(server.value);
    } else {
      setHealth(null);
      const cause: unknown = server.reason;
      setError(cause instanceof Error && cause.name === "Error" ? cause.message : "تعذر فحص حالة النظام.");
    }
    setPending(false);
  }, []);

  function run() {
    setPending(true);
    setError(null);
    void checkAll().then(show);
  }

  useEffect(() => {
    void checkAll().then(show);
  }, [show]);

  const describe = (ready: boolean | undefined, fallback = "غير متاح", ok = "جاهز") =>
    pending ? "جارٍ الفحص..." : ready === undefined ? "—" : ready ? ok : fallback;
  const latency = health?.latencyMs ? `متصل (${health.latencyMs} مللي ثانية)` : "متصل";

  const rows: Array<[string, string]> = [
    ["بيئة التشغيل", describe(health ? health.environment === "production" : undefined, "تطوير", "إنتاج")],
    ["متغيرات Supabase العامة", describe(health?.supabaseReady, "ناقصة", "مضبوطة")],
    ["الاتصال بقاعدة البيانات", describe(health?.databaseReachable, "غير متصل", latency)],
    ["وصول الحساب إلى بيانات المتجر", describe(health?.dataAccessReady, "محجوب، يلزم الترحيل 019", "متاح")],
    ["تخزين الشعار", describe(health?.bucketReady)],
    ["الإعداد الأول والتصفير", describe(health?.setupReady, "محلي فقط، يلزم الترحيل 018")],
    ["دالة تسجيل الدخول", health?.loginReady ? health.loginRpc ?? "جاهزة" : describe(health?.loginReady, "غير مثبتة")],
    ["تفاصيل خطأ الدخول", health?.loginDiagnostic ?? "—"],
    ["حفظ هوية المستندات", describe(health?.snapshotsReady, "محلي فقط، يلزم الترحيل 018")],
    ["اتصال الجهاز", describe(device?.online, "غير متصل", "متصل")],
    ["التخزين المحلي", describe(device?.storage)],
    ["اتصال آمن (HTTPS)", describe(device?.secure, "غير آمن")],
    ["فواتير بانتظار المزامنة", device ? String(device.unsynced) : "—"],
    ["الطباعة الافتراضية", printMode === "a4" ? "فاتورة A4" : "إيصال حراري"],
  ];

  return (
    <SettingsSection
      title="الفحص الذاتي للبيئة"
      flush
      action={
        <button type="button" disabled={pending} onClick={run} className="btn-secondary">
          <Icon icon={RefreshCw} />
          {pending ? "جارٍ الفحص..." : "إعادة الفحص"}
        </button>
      }
    >
      <table className="w-full text-sm">
        <tbody className="divide-y divide-zinc-100">
          {rows.map(([label, value]) => (
            <tr key={label}>
              <td className="py-3 text-zinc-500">{label}</td>
              <td className="py-3 text-end font-medium whitespace-normal! text-zinc-900">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {error ? (
        <div className="border-t border-zinc-200/80 px-6 py-4">
          <SettingsFeedback error={error} />
        </div>
      ) : null}
    </SettingsSection>
  );
}
