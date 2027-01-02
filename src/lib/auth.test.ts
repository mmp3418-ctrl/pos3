import assert from "node:assert/strict";
import test from "node:test";

const MIN_PASSWORD_LENGTH = 6;

function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

function validateNewPassword(next: string, confirm: string): string | null {
  if (next.length < MIN_PASSWORD_LENGTH) {
    return `كلمة المرور الجديدة يجب ألا تقل عن ${MIN_PASSWORD_LENGTH} أحرف.`;
  }
  if (next !== confirm) {
    return "تأكيد كلمة المرور غير مطابق.";
  }
  return null;
}

test("usernames are trimmed and lowercased", () => {
  assert.equal(normalizeUsername(" Admin "), "admin");
});

test("new passwords require length and a matching confirmation", () => {
  assert.equal(
    validateNewPassword("123", "123"),
    `كلمة المرور الجديدة يجب ألا تقل عن ${MIN_PASSWORD_LENGTH} أحرف.`,
  );
  assert.equal(validateNewPassword("123456", "654321"), "تأكيد كلمة المرور غير مطابق.");
  assert.equal(validateNewPassword("123456", "123456"), null);
});
