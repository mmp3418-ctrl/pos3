import { RoleGuard } from "@/components/auth/RoleGuard";
import { ReportsInstantPage } from "@/components/reports/ReportsInstantPage";

export const metadata = {
  title: "التقارير | محل احمد لمواد التنظيف",
};

export default function ReportsPage() {
  return (
    <RoleGuard allow={["admin"]}>
      <ReportsInstantPage />
    </RoleGuard>
  );
}
