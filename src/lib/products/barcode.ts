import type { AppDb } from "@/lib/data/db";
import { ean13Checksum } from "@/lib/barcode/ean13";
import { readerFor } from "@/lib/offline/reader";

export function generateBarcode(prefix: string): string {
  const safePrefix = prefix.replace(/[^0-9A-Z]/gi, "").toUpperCase() || "200";
  const stamp = Date.now().toString().slice(-8);
  const random = Math.floor(Math.random() * 90 + 10).toString();
  return `${safePrefix}${stamp}${random}`.slice(0, 16);
}

export function generateEan13Barcode(prefix: string): string {
  const digits = prefix.replace(/\D/g, "").slice(0, 3).padStart(3, "2");
  const body = `${digits}${Date.now().toString().slice(-7)}${Math.floor(Math.random() * 90 + 10)}`.slice(
    0,
    12,
  );
  const twelve = body.padEnd(12, "0");
  return `${twelve}${ean13Checksum(twelve)}`;
}

export async function barcodeExists(
  db: AppDb,
  barcode: string,
  excludeProductId?: string | null,
): Promise<boolean> {
  let query = (await readerFor(db, ["products"])).from("products").select("id").eq("barcode", barcode);
  if (excludeProductId) {
    query = query.neq("id", excludeProductId);
  }

  const result = await query.maybeSingle();
  return Boolean(result.data?.id);
}

export async function generateUniqueBarcode(
  db: AppDb,
  prefix: string,
): Promise<{ barcode: string | null; error: string | null }> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const barcode = generateEan13Barcode(prefix);
    try {
      if (!(await barcodeExists(db, barcode))) {
        return { barcode, error: null };
      }
    } catch {
      return { barcode: null, error: "تعذر التحقق من فرادة الباركود." };
    }
  }

  return { barcode: null, error: "تعذر توليد باركود فريد. أعد المحاولة." };
}
