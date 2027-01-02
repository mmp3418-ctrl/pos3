import { RoleGuard } from "@/components/auth/RoleGuard";
import { PurchasesInstantPage } from "@/components/purchases/PurchasesInstantPage";

export const metadata = {
  title: "المشتريات | محل احمد لمواد التنظيف",
};

export default function PurchasesPage() {
  return (
    <RoleGuard allow={["admin"]}>
      <PurchasesInstantPage />
    </RoleGuard>
  );
}
