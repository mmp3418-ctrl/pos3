export function getProductErrorMessage(
  error: { message?: string; code?: string } | null,
  fallback: string,
): string {
  const message = error?.message?.trim() ?? "";
  const code = error?.code ?? "";

  if (code === "42501" || message.includes("row-level security") || message.includes("permission denied")) {
    return "إضافة المنتجات وتعديلها متاحة للمدير فقط.";
  }

  if (code === "23505" || message.includes("duplicate key") || message.includes("unique")) {
    if (message.includes("barcode") || message.includes("products_barcode")) {
      return "هذا الباركود مستخدم لصنف آخر.";
    }

    if (message.includes("categories_name") || message.includes("categories")) {
      return "اسم التصنيف مستخدم بالفعل.";
    }

    return "القيمة المدخلة مستخدمة بالفعل.";
  }

  if (message.includes("adjust_stock") && message.includes("Could not find the function")) {
    return "تسوية المخزون غير متاحة حاليًا. يلزم تحديث قاعدة البيانات (004).";
  }

  if (message) {
    return message.replace(/^.*ERROR:\s*/i, "");
  }

  return fallback;
}
