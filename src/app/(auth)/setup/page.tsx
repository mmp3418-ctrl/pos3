import type { Metadata } from "next";

import { FirstRunReset } from "@/components/setup/FirstRunReset";
import { SetupWizard } from "@/components/setup/SetupWizard";

export const metadata: Metadata = {
  title: "إعداد المنظومة | منظومة المتجر",
  description: "خطوات الإعداد الأول للمحل وحساب المدير.",
  robots: { index: false, follow: false },
};

export default function SetupPage() {
  return (
    <main className="flex min-h-dvh items-start justify-center px-4 py-10 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:items-center">
      <div className="w-full max-w-xl">
        <SetupWizard />
        <FirstRunReset />
      </div>
    </main>
  );
}
