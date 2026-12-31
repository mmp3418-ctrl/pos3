import { requireRole } from "@/lib/auth/session";
import type { UserRole } from "@/types/database";

type RoleGuardProps = {
  allow: UserRole[];
  children: React.ReactNode;
};

export async function RoleGuard({ allow, children }: RoleGuardProps) {
  await requireRole(allow);
  return children;
}
