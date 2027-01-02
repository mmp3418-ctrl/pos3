import { MIN_PASSWORD_LENGTH } from "./cafe";

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function validateNewPassword(next: string, confirm: string): string | null {
  if (next.length < MIN_PASSWORD_LENGTH) {
    return `كلمة المرور الجديدة يجب ألا تقل عن ${MIN_PASSWORD_LENGTH} أحرف.`;
  }
  if (next !== confirm) {
    return "تأكيد كلمة المرور غير مطابق.";
  }
  return null;
}
