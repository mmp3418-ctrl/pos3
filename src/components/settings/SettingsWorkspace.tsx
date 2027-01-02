"use client";

import { FormEvent, useEffect, useRef, useState } from "react";

import { ChangePasswordDialog } from "@/components/ChangePasswordDialog";
import { Toast } from "@/components/pos/Toast";
import { ReceiptPreview, sampleSale } from "@/components/receipt/ReceiptPreview";
import { validateNewPassword } from "@/lib/auth-rules";
import {
  defaultPermissions,
  PAGE_KEYS,
  PAGE_LABELS,
  ROLE_LABELS,
  type CafeRole,
  type PageKey,
  type PagePermissions,
} from "@/lib/pages";
import { printSaleReceipt, testPrinterConnection } from "@/lib/print";
import {
  DEFAULT_PRINT_BRIDGE_URL,
  fetchSettings,
  readSettings,
  saveSettings,
  subscribeSettings,
  type CafeSettings,
  type PrintCopies,
  type PrintMode,
} from "@/lib/settings";
import { syncFailureText } from "@/lib/sync-logic";
import { ensureLocalUsers, fetchUsers, readUsers, saveUser, subscribeUsers, type CafeUser } from "@/lib/users";
import { useShell } from "@/components/shell/ShellContext";

const field = "min-h-11 rounded-xl border border-line bg-white px-3 text-ink disabled:opacity-60";
type SettingsTab = "business" | "hardware" | "invoice" | "users";

export function SettingsWorkspace({ username }: { username: string }) {
  const { search } = useShell();
  const [tab, setTab] = useState<SettingsTab>("business");
  const [settings, setSettings] = useState<CafeSettings>(() => readSettings());
  const [users, setUsers] = useState<CafeUser[]>(() => readUsers());
  const [pending, setPending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [printerStatus, setPrinterStatus] = useState("لم يُختبر الاتصال بعد.");
  const [testingPrinter, setTestingPrinter] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);

  const [userId, setUserId] = useState<string | undefined>();
  const [userName, setUserName] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<CafeRole>("cashier");
  const [active, setActive] = useState(true);
  const [permissions, setPermissions] = useState<PagePermissions>(() => defaultPermissions("cashier"));
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [userError, setUserError] = useState<string | null>(null);

  useEffect(() => {
    void ensureLocalUsers().then(() => setUsers(readUsers()));
    void fetchSettings().then(setSettings);
    void fetchUsers().then(setUsers);
    const stopSettings = subscribeSettings(() => setSettings(readSettings()));
    const stopUsers = subscribeUsers(() => setUsers(readUsers()));
    return () => {
      stopSettings();
      stopUsers();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.includes("تعذرت") || toast.includes("الانتظار") ? 6000 : 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function persistSettings(next: CafeSettings) {
    setSettings(next);
    setPending(true);
    try {
      const result = await saveSettings(next);
      setSettings(result.settings);
      setToast(result.synced ? "تم حفظ الإعدادات." : syncFailureText(result.error));
    } finally {
      setPending(false);
    }
  }

  function patch<K extends keyof CafeSettings>(key: K, value: CafeSettings[K]) {
    const next = { ...settings, [key]: value };
    setSettings(next);
  }

  function fillUser(user: CafeUser | null) {
    setUserId(user?.id);
    setUserName(user?.username ?? "");
    setFullName(user?.full_name ?? "");
    setRole(user?.role ?? "cashier");
    setActive(user?.active ?? true);
    setPermissions(user?.permissions ?? defaultPermissions("cashier"));
    setPassword("");
    setConfirm("");
    setUserError(null);
  }

  async function handleUserSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!userName.trim()) {
      setUserError("اسم المستخدم مطلوب.");
      return;
    }
    if (!userId || password) {
      const validation = validateNewPassword(password || "x", confirm || "y");
      if (!userId && validation) {
        setUserError(password ? validation : "كلمة المرور مطلوبة للمستخدم الجديد.");
        return;
      }
      if (userId && password && validation) {
        setUserError(validation);
        return;
      }
    }
    setPending(true);
    setUserError(null);
    try {
      const result = await saveUser({
        id: userId,
        username: userName,
        full_name: fullName,
        role,
        active,
        permissions,
        password: password || undefined,
      });
      if (!result.ok) {
        setUserError(result.error);
        return;
      }
      setUsers(result.users);
      fillUser(null);
      setToast(result.synced ? "تم حفظ المستخدم." : syncFailureText(result.error));
    } finally {
      setPending(false);
    }
  }

  const tabs: Array<[SettingsTab, string]> = [
    ["business", "إعدادات المنشأة"],
    ["hardware", "إعدادات الطابعات والأجهزة"],
    ["invoice", "إعدادات الفواتير"],
    ["users", "المستخدمون والصلاحيات"],
  ];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-hidden">
      <nav aria-label="أقسام الإعدادات" className="flex flex-wrap gap-2">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? "page" : undefined}
            onClick={() => setTab(id)}
            className={`min-h-11 rounded-full px-4 text-sm font-medium ${
              tab === id ? "bg-accent text-white" : "border border-line bg-card"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "business" ? (
        <form
          className="overflow-auto rounded-2xl border border-line bg-card p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void persistSettings(settings);
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-2 text-sm">
              <span className="font-medium">اسم النشاط</span>
              <input value={settings.business_name} onChange={(event) => patch("business_name", event.target.value)} className={field} />
            </label>
            <label className="grid gap-2 text-sm">
              <span className="font-medium">العنوان</span>
              <input value={settings.address} onChange={(event) => patch("address", event.target.value)} className={field} />
            </label>
            <label className="grid gap-2 text-sm">
              <span className="font-medium">الهاتف</span>
              <input dir="ltr" value={settings.phone} onChange={(event) => patch("phone", event.target.value)} className={field} />
            </label>
            <label className="grid gap-2 text-sm">
              <span className="font-medium">الرقم الضريبي</span>
              <input dir="ltr" value={settings.tax_id} onChange={(event) => patch("tax_id", event.target.value)} className={field} />
            </label>
            <label className="grid gap-2 text-sm">
              <span className="font-medium">العملة</span>
              <input value={settings.currency} onChange={(event) => patch("currency", event.target.value)} className={field} />
            </label>
          </div>
          <button type="submit" disabled={pending} className="mt-5 min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60">
            {pending ? "جارٍ الحفظ..." : "حفظ إعدادات المنشأة"}
          </button>
        </form>
      ) : null}

      {tab === "hardware" ? (
        <form
          className="overflow-auto rounded-2xl border border-line bg-card p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void persistSettings(settings);
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-2 text-sm">
              <span className="font-medium">طابعة الإيصالات</span>
              <input value={settings.receipt_printer} onChange={(event) => patch("receipt_printer", event.target.value)} className={field} />
            </label>
            <label className="grid gap-2 text-sm">
              <span className="font-medium">طابعة الملصقات</span>
              <input value={settings.label_printer} onChange={(event) => patch("label_printer", event.target.value)} className={field} />
            </label>
          </div>
          <div className="mt-4 grid gap-3">
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={settings.barcode_scanner} onChange={(event) => patch("barcode_scanner", event.target.checked)} />
              قارئ الباركود مفعّل
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={settings.cash_drawer} onChange={(event) => patch("cash_drawer", event.target.checked)} />
              فتح درج النقد
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={settings.auto_cut} onChange={(event) => patch("auto_cut", event.target.checked)} />
              قص الورق تلقائياً
            </label>
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">طريقة الاتصال</legend>
              {(
                [
                  ["silent_bridge", "وكيل محلي / جسر HTTP"],
                  ["network_escpos", "طابعة شبكة أو واي فاي"],
                  ["browser_silent_iframe", "إطار المتصفح المخفي"],
                  ["disabled", "إيقاف الطباعة التلقائية"],
                ] as Array<[PrintMode, string]>
              ).map(([value, label]) => (
                <label key={value} className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="print_mode"
                    checked={settings.print_mode === value}
                    onChange={() => {
                      const next = {
                        ...settings,
                        print_mode: value,
                        silent_print: value === "silent_bridge" || value === "network_escpos",
                        auto_print: value !== "disabled",
                      };
                      setSettings(next);
                    }}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
            <label className="grid gap-2 text-sm">
              <span className="font-medium">عنوان وكيل الطباعة</span>
              <input
                dir="ltr"
                value={settings.print_bridge_url}
                onChange={(event) => patch("print_bridge_url", event.target.value)}
                placeholder={DEFAULT_PRINT_BRIDGE_URL}
                className={field}
              />
            </label>
            {settings.print_mode === "network_escpos" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid gap-2 text-sm">
                  <span className="font-medium">عنوان الطابعة</span>
                  <input
                    dir="ltr"
                    value={settings.printer_host}
                    onChange={(event) => patch("printer_host", event.target.value)}
                    className={field}
                  />
                </label>
                <label className="grid gap-2 text-sm">
                  <span className="font-medium">المنفذ</span>
                  <input
                    dir="ltr"
                    inputMode="numeric"
                    value={String(settings.printer_port)}
                    onChange={(event) => patch("printer_port", Number(event.target.value) || 9100)}
                    className={field}
                  />
                </label>
              </div>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-2 text-sm">
                <span className="font-medium">عرض الورق</span>
                <select
                  value={settings.paper_width}
                  onChange={(event) => patch("paper_width", event.target.value === "58mm" ? "58mm" : "80mm")}
                  className={field}
                >
                  <option value="80mm">80mm</option>
                  <option value="58mm">58mm</option>
                </select>
              </label>
              <label className="grid gap-2 text-sm">
                <span className="font-medium">عدد النسخ</span>
                <select
                  value={settings.print_copies}
                  onChange={(event) => patch("print_copies", Number(event.target.value) as PrintCopies)}
                  className={field}
                >
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                </select>
              </label>
            </div>
            <p role="status" className="rounded-xl border border-line bg-canvas px-3 py-2 text-sm">
              {printerStatus}
            </p>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="submit" disabled={pending} className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60">
              حفظ الأجهزة
            </button>
            <button
              type="button"
              disabled={testingPrinter}
              onClick={() => {
                setTestingPrinter(true);
                void testPrinterConnection(settings).then((result) => {
                  setPrinterStatus(result.message);
                  setToast(result.message);
                  setTestingPrinter(false);
                });
              }}
              className="min-h-11 rounded-xl border border-line px-4 text-sm font-medium disabled:opacity-60"
            >
              {testingPrinter ? "جارٍ الاختبار..." : "اختبار الاتصال"}
            </button>
            <button
              type="button"
              onClick={() => {
                void printSaleReceipt({
                  sale: sampleSale(username),
                  settings,
                  node: previewRef.current,
                }).then((result) => {
                  setToast(result.notice ?? "أُرسلت فاتورة تجريبية.");
                });
              }}
              className="min-h-11 rounded-xl border border-line px-4 text-sm font-medium"
            >
              طباعة فاتورة تجريبية
            </button>
          </div>
          <div ref={previewRef} className="mt-5">
            <ReceiptPreview settings={settings} sale={sampleSale(username)} />
          </div>
        </form>
      ) : null}

      {tab === "invoice" ? (
        <div className="grid min-h-0 flex-1 gap-4 overflow-hidden lg:grid-cols-[1fr_auto]">
          <form
            className="overflow-auto rounded-2xl border border-line bg-card p-5"
            onSubmit={(event) => {
              event.preventDefault();
              void persistSettings(settings);
            }}
          >
            <label className="grid gap-2 text-sm">
              <span className="font-medium">نص الترويسة</span>
              <input value={settings.header_text} onChange={(event) => patch("header_text", event.target.value)} className={field} />
            </label>
            <label className="mt-4 grid gap-2 text-sm">
              <span className="font-medium">نص التذييل</span>
              <input value={settings.footer_text} onChange={(event) => patch("footer_text", event.target.value)} className={field} />
            </label>
            <label className="mt-4 grid gap-2 text-sm">
              <span className="font-medium">عرض الورق</span>
              <select
                value={settings.paper_width}
                onChange={(event) => patch("paper_width", event.target.value === "58mm" ? "58mm" : "80mm")}
                className={field}
              >
                <option value="80mm">80mm</option>
                <option value="58mm">58mm</option>
              </select>
            </label>
            <div className="mt-4 grid gap-2 text-sm">
              {(
                [
                  ["show_address", "العنوان"],
                  ["show_phone", "الهاتف"],
                  ["show_tax", "الضريبة"],
                  ["show_cashier", "الكاشير"],
                  ["show_payment_breakdown", "تفصيل الدفع"],
                  ["auto_print", "طباعة تلقائية"],
                ] as Array<[keyof CafeSettings, string]>
              ).map(([key, label]) => (
                <label key={key} className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(settings[key])}
                    onChange={(event) => patch(key, event.target.checked as CafeSettings[typeof key])}
                  />
                  {label}
                </label>
              ))}
            </div>
            <button type="submit" disabled={pending} className="mt-5 min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60">
              حفظ الفاتورة
            </button>
          </form>
          <div className="overflow-auto rounded-2xl border border-line bg-card p-5">
            <h2 className="mb-3 text-base font-semibold">معاينة الفاتورة</h2>
            <ReceiptPreview settings={settings} sale={sampleSale(username)} />
          </div>
        </div>
      ) : null}

      {tab === "users" ? (
        <div className="grid min-h-0 flex-1 gap-4 overflow-hidden lg:grid-cols-2">
          <form onSubmit={handleUserSubmit} className="overflow-auto rounded-2xl border border-line bg-card p-5">
            <h2 className="text-base font-semibold">{userId ? "تعديل مستخدم" : "إضافة مستخدم"}</h2>
            <div className="mt-4 grid gap-3">
              <label className="grid gap-2 text-sm">
                <span className="font-medium">اسم المستخدم</span>
                <input value={userName} onChange={(event) => setUserName(event.target.value)} className={field} />
              </label>
              <label className="grid gap-2 text-sm">
                <span className="font-medium">الاسم الكامل</span>
                <input value={fullName} onChange={(event) => setFullName(event.target.value)} className={field} />
              </label>
              <label className="grid gap-2 text-sm">
                <span className="font-medium">الدور</span>
                <select
                  value={role}
                  onChange={(event) => {
                    const next = event.target.value as CafeRole;
                    setRole(next);
                    setPermissions(defaultPermissions(next));
                  }}
                  className={field}
                >
                  {Object.entries(ROLE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />
                الحساب نشط
              </label>
              <fieldset className="grid gap-2">
                <legend className="text-sm font-medium">صلاحيات الصفحات</legend>
                {PAGE_KEYS.map((key: PageKey) => (
                  <label key={key} className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={permissions[key]}
                      onChange={(event) => setPermissions((current) => ({ ...current, [key]: event.target.checked }))}
                    />
                    {PAGE_LABELS[key]}
                  </label>
                ))}
              </fieldset>
              <label className="grid gap-2 text-sm">
                <span className="font-medium">{userId ? "إعادة تعيين كلمة المرور (اختياري)" : "كلمة المرور"}</span>
                <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} className={field} />
              </label>
              <label className="grid gap-2 text-sm">
                <span className="font-medium">تأكيد كلمة المرور</span>
                <input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} className={field} />
              </label>
            </div>
            {userError ? <p role="alert" className="mt-3 text-sm font-medium">{userError}</p> : null}
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="submit" disabled={pending} className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60">
                حفظ المستخدم
              </button>
              {userId ? (
                <button type="button" onClick={() => fillUser(null)} className="min-h-11 rounded-xl border border-line px-4 text-sm font-medium">
                  إلغاء التعديل
                </button>
              ) : null}
              <button type="button" onClick={() => setPasswordOpen(true)} className="min-h-11 rounded-xl border border-line px-4 text-sm font-medium">
                تغيير كلمة مروري
              </button>
            </div>
          </form>
          <section className="overflow-auto rounded-2xl border border-line bg-card">
            <div className="border-b border-line px-5 py-4">
              <h2 className="text-base font-semibold">المستخدمون</h2>
            </div>
            <ul className="divide-y divide-zinc-100">
              {users
                .filter((user) => {
                  const needle = search.trim().toLowerCase();
                  return (
                    !needle ||
                    user.username.toLowerCase().includes(needle) ||
                    user.full_name.toLowerCase().includes(needle)
                  );
                })
                .map((user) => (
                <li key={user.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div>
                    <p className="font-medium">{user.full_name}</p>
                    <p className="text-sm text-muted">
                      {user.username} — {ROLE_LABELS[user.role]} — {user.active ? "نشط" : "موقوف"}
                    </p>
                  </div>
                  <button type="button" onClick={() => fillUser(user)} className="min-h-11 rounded-xl border border-line px-3 text-sm font-medium">
                    تعديل
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}

      <Toast message={toast} />
      {passwordOpen ? <ChangePasswordDialog username={username} onClose={() => setPasswordOpen(false)} /> : null}
      {tab !== "hardware" ? (
        <div className="hidden">
          <div ref={previewRef}>
            <ReceiptPreview settings={settings} sale={sampleSale(username)} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
