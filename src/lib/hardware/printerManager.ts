import { ENABLE_REAL_PRINTING } from "@/config/productionFlags";
import {
  forgetConnectedRole,
  pairHardwareRole,
  sendBytesToRole,
} from "@/lib/hardware/pairing";
import {
  buildEscPosReceipt,
  buildTsplLabel,
  containsArabic,
} from "@/lib/hardware/escpos";
import { appendHardwareLog } from "@/lib/hardware/storage";
import type { HardwareActionResult, HardwareTransport, PrintProfile } from "@/lib/hardware/types";

function applyPrintPageStyle(profile: PrintProfile | "idle"): void {
  let style = document.getElementById("print-page-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "print-page-style";
    document.head.appendChild(style);
  }

  if (profile === "large_a4") {
    style.textContent = "@media print { @page { size: A4 portrait; margin: 12mm; } }";
    return;
  }

  style.textContent = "@media print { @page { size: 80mm auto; margin: 4mm; } }";
}

export function setPrintProfile(profile: PrintProfile | "idle"): void {
  if (typeof document === "undefined") {
    return;
  }

  if (profile === "idle") {
    delete document.documentElement.dataset.printProfile;
    applyPrintPageStyle("thermal_80mm");
    return;
  }

  document.documentElement.dataset.printProfile = profile;
  applyPrintPageStyle(profile);
}

export async function pairPrinter(
  role: PrintProfile,
  transport: HardwareTransport,
): Promise<HardwareActionResult> {
  return pairHardwareRole(role, transport);
}

export async function printThermalReceipt(lines: string[]): Promise<HardwareActionResult> {
  const payloadText = lines.join("\n");
  const arabic = containsArabic(payloadText);
  const sent = !ENABLE_REAL_PRINTING || arabic ? false : await sendBytesToRole("thermal_80mm", buildEscPosReceipt(lines));

  if (sent) {
    return { ok: true, message: "تم إرسال الإيصال إلى الطابعة الحرارية." };
  }

  setPrintProfile("thermal_80mm");
  window.print();
  window.setTimeout(() => setPrintProfile("idle"), 500);
  return {
    ok: true,
    usedFallback: true,
    message: arabic
      ? "تم استخدام طباعة المتصفح لأن النص العربي يحتاج تخطيطًا آمنًا."
      : "تم استخدام طباعة المتصفح كمسار احتياطي.",
  };
}

/** Sends the receipt to the paired printer only. Checkout never opens the browser print dialog. */
export async function printThermalReceiptSilent(lines: string[]): Promise<void> {
  try {
    if (!ENABLE_REAL_PRINTING) {
      appendHardwareLog("الطباعة الصامتة: الإرسال الحقيقي معطّل في هذا النشر.");
      return;
    }
    const sent = await sendBytesToRole("thermal_80mm", buildEscPosReceipt(lines));
    appendHardwareLog(sent ? "أُرسل الإيصال إلى جسر الطباعة في الخلفية." : "تعذر إرسال الإيصال الصامت إلى الطابعة.");
  } catch (error) {
    console.warn("silent receipt print failed", error);
    appendHardwareLog("تعذر إرسال الإيصال الصامت إلى الطابعة.");
  }
}

export async function printBarcodeLabel(input: {
  name: string;
  barcode: string;
  priceLabel: string;
}): Promise<HardwareActionResult> {
  const sent = !ENABLE_REAL_PRINTING || containsArabic(input.name)
    ? false
    : await sendBytesToRole("label_printer", buildTsplLabel(input));

  if (sent) {
    return { ok: true, message: "تم إرسال الملصق إلى طابعة الباركود." };
  }

  setPrintProfile("label_printer");
  window.print();
  window.setTimeout(() => setPrintProfile("idle"), 500);
  return {
    ok: true,
    usedFallback: true,
    message: "تم استخدام طباعة المتصفح لملصقات الباركود.",
  };
}

export async function printLargeDocument(): Promise<HardwareActionResult> {
  setPrintProfile("large_a4");
  window.print();
  window.setTimeout(() => setPrintProfile("idle"), 500);
  appendHardwareLog("تم فتح طباعة مستند.");
  return {
    ok: true,
    usedFallback: true,
    message: "تم فتح طباعة مستند.",
  };
}

export async function sendRawToThermal(payload: Uint8Array): Promise<boolean> {
  return sendBytesToRole("thermal_80mm", payload);
}

export function forgetPrinter(role: PrintProfile): void {
  forgetConnectedRole(role);
}
