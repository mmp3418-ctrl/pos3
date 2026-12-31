export function getRefundErrorMessage(error: { message?: string } | null): string {
  const message = error?.message?.trim();

  if (!message) {
    return "تعذر تنفيذ المرتجع. حاول مرة أخرى.";
  }

  if (
    (message.includes("refund_sale") && message.includes("Could not find the function")) ||
    message.includes("PGRST202")
  ) {
    return "المرتجعات غير متاحة حاليًا. يلزم تحديث قاعدة البيانات (006).";
  }

  if (message.includes("sale_refunds") || message.includes("sale_refund_items")) {
    return "المرتجعات غير متاحة حاليًا. يلزم تحديث قاعدة البيانات (006).";
  }

  return message.replace(/^.*ERROR:\s*/i, "");
}
