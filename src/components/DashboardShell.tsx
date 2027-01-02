"use client";

import { useEffect, useMemo, useState } from "react";

import { ChangePasswordDialog } from "@/components/ChangePasswordDialog";
import { CashierWorkspace } from "@/components/pos/CashierWorkspace";
import { ExpensesWorkspace } from "@/components/expenses/ExpensesWorkspace";
import { ProductsWorkspace } from "@/components/products/ProductsWorkspace";
import { PurchasesWorkspace } from "@/components/purchases/PurchasesWorkspace";
import { ReportsWorkspace } from "@/components/reports/ReportsWorkspace";
import { SalesReturnsWorkspace } from "@/components/sales/SalesReturnsWorkspace";
import { SettingsWorkspace } from "@/components/settings/SettingsWorkspace";
import { ConnectionStatus } from "@/components/ui/ConnectionStatus";
import { firstAllowedPage, PAGE_KEYS, PAGE_LABELS, type PageKey } from "@/lib/pages";
import { readSettings, subscribeSettings } from "@/lib/settings";
import { startCafeSync } from "@/lib/sync";
import { ensureLocalUsers, permissionsFor, subscribeUsers } from "@/lib/users";

export function DashboardShell({
  username,
  onLogout,
}: {
  username: string;
  onLogout: () => void;
}) {
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [page, setPage] = useState<PageKey>("pos");
  const [settings, setSettings] = useState(() => readSettings());
  const [permTick, setPermTick] = useState(0);

  useEffect(() => {
    let stopped = false;
    let stopSync = () => {
      stopped = true;
    };
    void ensureLocalUsers().then(() => setPermTick((value) => value + 1));
    void startCafeSync().then((stop) => {
      if (stopped) {
        stop();
        return;
      }
      stopSync = stop;
    });
    const stopSettings = subscribeSettings(() => setSettings(readSettings()));
    const stopUsers = subscribeUsers(() => setPermTick((value) => value + 1));
    return () => {
      stopSync();
      stopSettings();
      stopUsers();
    };
  }, []);

  const permissions = useMemo(() => permissionsFor(username), [permTick, username]);
  const allowed = PAGE_KEYS.filter((key) => permissions[key]);

  useEffect(() => {
    if (!permissions[page]) {
      setPage(firstAllowedPage(permissions));
    }
  }, [page, permissions]);

  return (
    <div className="app-shell flex h-dvh min-h-dvh overflow-hidden bg-frame text-sm text-zinc-100">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 bg-frame-raised px-5 py-4">
          <div>
            <p className="text-base font-semibold text-white">{settings.business_name}</p>
            <p className="mt-0.5 text-zinc-300">{settings.address}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ConnectionStatus />
            <p className="px-2 text-zinc-200">
              المستخدم: <span className="font-medium text-white">{username}</span>
            </p>
            <button
              type="button"
              onClick={() => setPasswordOpen(true)}
              className="min-h-11 rounded-xl border border-white/15 px-3 font-medium text-white hover:bg-white/5"
            >
              تغيير كلمة المرور
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-11 rounded-xl bg-white px-3 font-semibold text-ink"
            >
              تسجيل الخروج
            </button>
          </div>
        </header>
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-3xl bg-canvas p-4 text-ink sm:p-5">
          <nav aria-label="أقسام المنظومة" className="mb-4 flex flex-wrap gap-2">
            {allowed.map((key) => (
              <button
                key={key}
                type="button"
                aria-current={page === key ? "page" : undefined}
                onClick={() => setPage(key)}
                className={`min-h-11 rounded-full px-4 font-medium ${
                  page === key ? "bg-accent text-white" : "border border-line bg-card text-ink"
                }`}
              >
                {PAGE_LABELS[key]}
              </button>
            ))}
          </nav>
          <div className={page === "pos" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
            <CashierWorkspace cashier={username} />
          </div>
          {page === "products" ? <ProductsWorkspace /> : null}
          {page === "sales_returns" ? <SalesReturnsWorkspace cashier={username} /> : null}
          {page === "purchases" ? <PurchasesWorkspace /> : null}
          {page === "reports" ? <ReportsWorkspace /> : null}
          {page === "expenses" ? <ExpensesWorkspace /> : null}
          {page === "settings" ? <SettingsWorkspace username={username} /> : null}
        </main>
      </div>
      {passwordOpen ? (
        <ChangePasswordDialog username={username} onClose={() => setPasswordOpen(false)} />
      ) : null}
    </div>
  );
}
