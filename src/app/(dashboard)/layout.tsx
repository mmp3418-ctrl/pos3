import { cookies } from "next/headers";
import { Suspense } from "react";

import { DashboardShell } from "@/components/layout/DashboardShell";
import { parseShellCookie, SHELL_COOKIE } from "@/lib/cache/session-cache";
import type { LiveProfile } from "@/lib/data/session";
import type { LiveStoreSettings } from "@/lib/data/settings";
import type { LiveShift } from "@/lib/data/shifts";

type ShellState = {
  storeSettings: LiveStoreSettings;
  profile: LiveProfile;
  activeShift: LiveShift | null;
};

function asShellState(value: unknown): ShellState | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const shell = value as Partial<ShellState>;
  if (!shell.profile?.id || !shell.storeSettings) {
    return null;
  }

  return shell as ShellState;
}

async function DashboardLayoutInner({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = await cookies();
  const initialShell = asShellState(
    parseShellCookie(cookieStore.get(SHELL_COOKIE)?.value),
  );

  return (
    <DashboardShell initialShell={initialShell}>
      <Suspense fallback={null}>{children}</Suspense>
    </DashboardShell>
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <DashboardShell>
          <Suspense fallback={null}>{children}</Suspense>
        </DashboardShell>
      }
    >
      <DashboardLayoutInner>{children}</DashboardLayoutInner>
    </Suspense>
  );
}
