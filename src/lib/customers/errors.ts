export function getCustomerErrorMessage(
  error: { message?: string; code?: string } | null,
  fallback: string,
): string {
  const message = error?.message?.trim() ?? "";

  if (
    (message.includes("record_customer_payment") &&
      message.includes("Could not find the function")) ||
    error?.code === "PGRST202"
  ) {
    return "تحصيل الديون غير متاح حاليًا. يلزم تحديث قاعدة البيانات (008).";
  }

  if (message.includes("is_active") && message.includes("does not exist")) {
    return "تغيير حالة العميل غير متاح حاليًا. يلزم تحديث قاعدة البيانات (008).";
  }

  if (message) {
    return message.replace(/^.*ERROR:\s*/i, "");
  }

  return fallback;
}
