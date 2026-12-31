import { AppLink as Link } from "@/components/layout/AppLink";
import { Settings2 } from "lucide-react";

import { Icon } from "@/components/ui/Icon";

export function DisabledModuleView({ canOpenSettings = true }: { canOpenSettings?: boolean }) {
  return (
    <section className="app-empty flex flex-col items-center gap-2">
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">القسم معطّل</h1>
      <p className="text-sm text-zinc-500">هذا القسم معطّل حالياً من الإعدادات</p>
      {canOpenSettings ? (
        <Link href="/settings" className="btn-secondary mt-4">
          <Icon icon={Settings2} />
          فتح الإعدادات
        </Link>
      ) : null}
    </section>
  );
}

export function ForbiddenModuleView({ homePath }: { homePath: string }) {
  return (
    <section className="app-empty flex flex-col items-center gap-2">
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">لا تملك صلاحية هذا القسم</h1>
      <p className="text-sm text-zinc-500">تواصل مع المدير لمنحك صلاحية الدخول.</p>
      <Link href={homePath} className="btn-secondary mt-4">
        العودة إلى الرئيسية
      </Link>
    </section>
  );
}
