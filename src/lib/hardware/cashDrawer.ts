import { escPosDrawerKick } from "@/lib/hardware/escpos";
import { sendBytesToRole } from "@/lib/hardware/pairing";
import { sendRawToThermal } from "@/lib/hardware/printerManager";
import { appendHardwareLog, loadHardwareRegistry } from "@/lib/hardware/storage";
import type { HardwareActionResult } from "@/lib/hardware/types";

export async function openCashDrawer(): Promise<HardwareActionResult> {
  const registry = loadHardwareRegistry();
  const drawer = registry.cash_drawer;
  const printer = registry.thermal_80mm;

  const printerPulse =
    printer.transport === "usb" || printer.transport === "bluetooth" || printer.transport === "serial"
      ? await sendRawToThermal(escPosDrawerKick())
      : false;

  if (printerPulse) {
    appendHardwareLog("تم إرسال نبضة فتح الدرج عبر الطابعة الحرارية.");
    return { ok: true, message: "تم إرسال أمر فتح درج النقد عبر الطابعة." };
  }

  const dedicatedPulse =
    drawer.transport === "usb" || drawer.transport === "serial" || drawer.transport === "bluetooth"
      ? await sendBytesToRole("cash_drawer", escPosDrawerKick())
      : false;

  if (dedicatedPulse) {
    appendHardwareLog("تم إرسال نبضة فتح الدرج عبر القناة المباشرة.");
    return { ok: true, message: "تم إرسال أمر فتح درج النقد." };
  }

  appendHardwareLog("فتح درج يدوي: المتصفح أو نظام التشغيل لا يدعمان النبضة الحالية.");
  return {
    ok: false,
    usedFallback: true,
    message: "تعذر فتح الدرج آليًا. افتح الدرج يدويًا وتم تسجيل المحاولة.",
  };
}
