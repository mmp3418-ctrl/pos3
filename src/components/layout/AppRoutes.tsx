"use client";

import { Component, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { RotateCw } from "lucide-react";

import { CustomersInstantPage } from "@/components/customers/CustomersInstantPage";
import { DashboardInstantPage } from "@/components/dashboard/DashboardInstantPage";
import { ExpensesInstantPage } from "@/components/expenses/ExpensesInstantPage";
import { AppLink } from "@/components/layout/AppLink";
import { PosInstantPage } from "@/components/pos/PosInstantPage";
import { ProductsPageView } from "@/components/products/ProductsPageView";
import { PurchasesInstantPage } from "@/components/purchases/PurchasesInstantPage";
import { ReportsInstantPage } from "@/components/reports/ReportsInstantPage";
import { SalesInstantPage } from "@/components/sales/SalesInstantPage";
import { SettingsInstantPage } from "@/components/settings/SettingsInstantPage";
import { Icon } from "@/components/ui/Icon";
import { navigate, readLocation, subscribeLocation } from "@/lib/navigation/client";
import { DASHBOARD_TITLES, resolveAppHref, type AppLocation } from "@/lib/navigation/routes";
import { POS3_STORE_NAME } from "@/lib/pos3/schema";

/**
 * The address in the browser. A cached shell may have been rendered for
 * another page, so the server's idea of the path is used only until hydration.
 */
export function useAppLocation(): AppLocation & { known: boolean } {
  const serverPath = usePathname();
  const href = useSyncExternalStore(subscribeLocation, readLocation, () => serverPath);
  const resolved = resolveAppHref(href);
  return resolved ? { ...resolved, known: true } : { pathname: href.split("?")[0], search: "", known: false };
}

class RouteBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("page failed to render", error);
  }

  render() {
    if (!this.state.failed) {
      return this.props.children;
    }
    return (
      <section role="alert" className="app-empty flex flex-col items-center gap-3">
        <h1 className="text-xl font-semibold text-foreground">تعذر عرض هذه الصفحة</h1>
        <p className="text-muted">العمليات المحفوظة على الجهاز لم تتأثر.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className="btn-primary" onClick={() => this.setState({ failed: false })}>
            <Icon icon={RotateCw} />
            إعادة المحاولة
          </button>
          <AppLink href="/" className="btn-secondary">
            العودة إلى الرئيسية
          </AppLink>
        </div>
      </section>
    );
  }
}

function pageFor({ pathname, search }: AppLocation): ReactNode {
  switch (pathname) {
    case "/":
      return <DashboardInstantPage />;
    case "/pos":
      return <PosInstantPage />;
    case "/products":
      return <ProductsPageView search={search} />;
    case "/sales":
      return <SalesInstantPage />;
    case "/customers":
      return <CustomersInstantPage />;
    case "/expenses":
    case "/shifts":
      return <ExpensesInstantPage />;
    case "/purchases":
      return <PurchasesInstantPage />;
    case "/reports":
      return <ReportsInstantPage />;
    case "/settings":
      return <SettingsInstantPage initialTab={new URLSearchParams(search).get("tab") ?? undefined} />;
    default:
      return null;
  }
}

export function AppRoutes({ location, fallback }: { location: AppLocation & { known: boolean }; fallback: ReactNode }) {
  const { pathname, search, known } = location;

  useEffect(() => {
    if (!known) {
      return;
    }
    if (readLocation() !== `${pathname}${search}`) {
      navigate(`${pathname}${search}`, { replace: true });
    }
    document.title = `${DASHBOARD_TITLES[pathname]} | ${POS3_STORE_NAME}`;
  }, [known, pathname, search]);

  if (!known) {
    return fallback;
  }
  return <RouteBoundary key={pathname}>{pageFor(location)}</RouteBoundary>;
}
