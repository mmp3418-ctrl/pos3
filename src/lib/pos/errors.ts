export function getSaleErrorMessage(error: { message?: string } | null): string {
  const message = error?.message?.trim();

  if (!message) {
    return "تعذر إتمام البيع. حاول مرة أخرى.";
  }

  const cleaned = message.replace(/^.*ERROR:\s*/i, "").replace(/\s+/g, " ").trim();

  if (
    cleaned.includes("invalid input value for enum") ||
    cleaned.includes("payment_method")
  ) {
    return "طريقة الدفع هذه غير متاحة حاليًا. يلزم تحديث قاعدة البيانات.";
  }

  return cleaned;
}
