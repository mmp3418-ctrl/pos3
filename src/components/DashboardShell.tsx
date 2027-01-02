"use client";

import { useEffect, useMemo, useState } from "react";

import { ChangePasswordDialog } from "@/components/ChangePasswordDialog";
import { DashboardWorkspace } from "@/components/dashboard/DashboardWorkspace";
import { ExpensesWorkspace } from "@/components/expenses/ExpensesWorkspace";
import { CashierWorkspace } from "@/components/pos/CashierWorkspace";
import { ProductsWorkspace } from "@/components/products/ProductsWorkspace";
import { PurchasesWorkspace } from "@/components/purchases/PurchasesWorkspace";
import { ReportsWorkspace } from "@/components/reports/ReportsWorkspace";
import { SalesReturnsWorkspace } from "@/components/sales/SalesReturnsWorkspace";
import { SettingsWorkspace } from "@/components/settings/SettingsWorkspace";
import { AppSidebar } from "@/components/shell/AppSidebar";
import { AppTopBar } from "@/components/shell/AppTopBar";
import { ShellProvider } from "@/components/shell/ShellContext";
import { rangeForPreset, toIsoDate, type DatePreset } from "@/lib/dates";
import { firstAllowedPage, PAGE_KEYS, type PageKey } from "@/lib/pages";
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [page, setPage] = useState<PageKey>(() => firstAllowedPage(permissionsFor(username)));
  const [settings, setSettings] = useState(() => readSettings());
  const [permTick, setPermTick] = useState(0);
  const [search, setSearch] = useState("");
  const [preset, setPreset] = useState<DatePreset>("today");
  const today = toIsoDate(new Date());
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);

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
  const range = rangeForPreset(preset, customFrom, customTo);

  useEffect(() => {
    if (!permissions[page]) {
      setPage(firstAllowedPage(permissions));
    }
  }, [page, permissions]);

  useEffect(() => {
    setSearch("");
  }, [page]);

  return (
    <div className="app-shell flex h-dvh min-h-dvh overflow-hidden bg-frame text-sm">
      <AppSidebar
        allowed={allowed}
        page={page}
        username={username}
        settings={settings}
        mobileOpen={menuOpen}
        onClose={() => setMenuOpen(false)}
        onPage={setPage}
        onPassword={() => setPasswordOpen(true)}
        onLogout={onLogout}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas text-ink">
        <ShellProvider
          value={{
            page,
            search,
            setSearch,
            preset,
            setPreset,
            customFrom,
            customTo,
            setCustomFrom,
            setCustomTo,
            range,
          }}
        >
          <AppTopBar
            page={page}
            search={search}
            onSearch={setSearch}
            preset={preset}
            onPreset={setPreset}
            customFrom={customFrom}
            customTo={customTo}
            onCustomFrom={setCustomFrom}
            onCustomTo={setCustomTo}
            onMenu={() => setMenuOpen(true)}
          />
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-hidden p-3 sm:p-5">
            {page === "dashboard" ? <DashboardWorkspace /> : null}
            <div className={page === "pos" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
              <CashierWorkspace cashier={username} />
            </div>
            {page === "products" ? <ProductsWorkspace /> : null}
            {page === "sales_returns" ? <SalesReturnsWorkspace cashier={username} /> : null}
            {page === "purchases" ? <PurchasesWorkspace /> : null}
            {page === "expenses" ? <ExpensesWorkspace /> : null}
            {page === "reports" ? <ReportsWorkspace /> : null}
            {page === "settings" ? <SettingsWorkspace username={username} /> : null}
          </main>
        </ShellProvider>
      </div>
      {passwordOpen ? (
        <ChangePasswordDialog username={username} onClose={() => setPasswordOpen(false)} />
      ) : null}
    </div>
  );
}
