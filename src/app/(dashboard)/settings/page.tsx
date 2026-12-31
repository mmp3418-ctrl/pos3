import { RoleGuard } from "@/components/auth/RoleGuard";
import { SettingsInstantPage } from "@/components/settings/SettingsInstantPage";

export const metadata = {
  title: "الإعدادات | منظومة المتجر",
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;

  return (
    <RoleGuard allow={["admin", "cashier"]}>
      <SettingsInstantPage initialTab={rawTab} />
    </RoleGuard>
  );
}
