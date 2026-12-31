import { RoleGuard } from "@/components/auth/RoleGuard";
import { DashboardInstantPage } from "@/components/dashboard/DashboardInstantPage";

export const metadata = {
  title: "التقارير | منظومة المتجر",
};

export default function ReportsPage() {
  return (
    <RoleGuard allow={["admin"]}>
      <DashboardInstantPage title="التقارير" />
    </RoleGuard>
  );
}
