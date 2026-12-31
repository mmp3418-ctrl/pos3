const MAX_LOGO_BYTES = 1_000_000;
const ALLOWED_LOGO_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

export type LogoFileCheck =
  | { ok: true; extension: "jpg" | "png" | "webp"; mime: keyof typeof ALLOWED_LOGO_TYPES }
  | { ok: false; error: string };

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((value, index) => bytes[index] === value);
}

export async function validateLogoFile(file: File): Promise<LogoFileCheck> {
  if (file.size <= 0 || file.size > MAX_LOGO_BYTES) {
    return { ok: false, error: "حجم الشعار يجب أن يكون بين 1 بايت و1 ميغابايت." };
  }

  const name = file.name.toLowerCase();
  const extensionOk =
    name.endsWith(".jpg") ||
    name.endsWith(".jpeg") ||
    name.endsWith(".png") ||
    name.endsWith(".webp");

  if (!extensionOk) {
    return { ok: false, error: "الشعار يجب أن يكون JPG أو PNG أو WEBP." };
  }

  const mime = file.type as keyof typeof ALLOWED_LOGO_TYPES;
  if (!(mime in ALLOWED_LOGO_TYPES)) {
    return { ok: false, error: "نوع ملف الشعار غير مدعوم." };
  }

  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const isJpeg = startsWith(bytes, [0xff, 0xd8, 0xff]);
  const isPng = startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]);
  const isWebp =
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50;

  if (
    (mime === "image/jpeg" && !isJpeg) ||
    (mime === "image/png" && !isPng) ||
    (mime === "image/webp" && !isWebp)
  ) {
    return { ok: false, error: "محتوى ملف الشعار لا يطابق نوعه." };
  }

  return { ok: true, extension: ALLOWED_LOGO_TYPES[mime], mime };
}
