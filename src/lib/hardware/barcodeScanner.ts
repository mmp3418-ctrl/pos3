import { normalizeBarcodeInput } from "@/lib/utils";
import type { HardwareActionResult, SerialPortLike } from "@/lib/hardware/types";

export type ScanHandler = (code: string) => void;

const BURST_GAP_MS = 45;
const MIN_SCAN_LENGTH = 3;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export function stripScannerAffixes(raw: string): string {
  return raw.replace(/^[\u0002\u0003*~]+/, "").replace(/[\r\n\t]+$/g, "");
}

export function startHidScannerListener(onScan: ScanHandler): () => void {
  let buffer = "";
  let lastAt = 0;

  function handleKey(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.metaKey) {
      return;
    }

    if (isEditableTarget(event.target)) {
      return;
    }

    const now = Date.now();
    if (now - lastAt > BURST_GAP_MS) {
      buffer = "";
    }
    lastAt = now;

    if (event.key === "Enter") {
      const normalized = normalizeBarcodeInput(stripScannerAffixes(buffer));
      buffer = "";
      if (normalized.length >= MIN_SCAN_LENGTH) {
        event.preventDefault();
        onScan(normalized);
      }
      return;
    }

    if (event.key.length === 1) {
      buffer += event.key;
    }
  }

  function handleSimulate(event: Event) {
    const detail = (event as CustomEvent<string>).detail;
    const normalized = normalizeBarcodeInput(stripScannerAffixes(detail ?? ""));
    if (normalized.length >= MIN_SCAN_LENGTH) {
      onScan(normalized);
    }
  }

  window.addEventListener("keydown", handleKey, true);
  window.addEventListener("manzuma:simulate-scan", handleSimulate);
  return () => {
    window.removeEventListener("keydown", handleKey, true);
    window.removeEventListener("manzuma:simulate-scan", handleSimulate);
  };
}

export function simulateBarcodeScan(code: string): void {
  window.dispatchEvent(new CustomEvent("manzuma:simulate-scan", { detail: code }));
}

export async function startSerialScanner(
  onScan: ScanHandler,
): Promise<{ stop: () => Promise<void>; result: HardwareActionResult }> {
  const hardwareNavigator = navigator as Navigator & {
    serial?: { requestPort: () => Promise<SerialPortLike> };
  };

  if (!hardwareNavigator.serial) {
    return {
      stop: async () => undefined,
      result: {
        ok: false,
        message: "Web Serial غير متاح في هذا المتصفح.",
        usedFallback: true,
      },
    };
  }

  const port = await hardwareNavigator.serial.requestPort();
  await port.open({ baudRate: 9600 });
  const reader = port.readable?.getReader();
  let stopped = false;
  const decoder = new TextDecoder();
  let buffer = "";

  void (async () => {
    while (!stopped && reader) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/[\r\n]+/);
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        const normalized = normalizeBarcodeInput(stripScannerAffixes(part));
        if (normalized) {
          onScan(normalized);
        }
      }
    }
  })();

  return {
    result: { ok: true, message: "تم تشغيل قارئ التسلسل." },
    stop: async () => {
      stopped = true;
      await reader?.cancel();
      await port.close();
    },
  };
}

type BarcodeDetectorLike = {
  detect: (source: CanvasImageSource) => Promise<Array<{ rawValue?: string }>>;
};

export async function startCameraScanner(
  video: HTMLVideoElement,
  onScan: ScanHandler,
): Promise<{ stop: () => void; result: HardwareActionResult }> {
  if (!navigator.mediaDevices?.getUserMedia) {
    return {
      stop: () => undefined,
      result: {
        ok: false,
        message: "الكاميرا غير مدعومة في هذا المتصفح.",
        usedFallback: true,
      },
    };
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment" },
      audio: false,
    });
  } catch {
    return {
      stop: () => undefined,
      result: {
        ok: false,
        message: "تم رفض إذن الكاميرا أو تعذر تشغيلها.",
      },
    };
  }

  video.srcObject = stream;
  await video.play();

  const Detector = (
    window as Window & {
      BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorLike;
    }
  ).BarcodeDetector;

  if (!Detector) {
    return {
      stop: () => {
        stream.getTracks().forEach((track) => track.stop());
      },
      result: {
        ok: false,
        message: "المتصفح يعرض الكاميرا لكنه لا يدعم قراءة الباركود منها.",
        usedFallback: true,
      },
    };
  }

  const detector = new Detector({
    formats: ["ean_13", "ean_8", "code_128", "code_39", "qr_code", "upc_a"],
  });
  let active = true;
  let lastCode = "";
  let lastAt = 0;

  const tick = async () => {
    if (!active) {
      return;
    }
    try {
      const codes = await detector.detect(video);
      const raw = codes[0]?.rawValue;
      const normalized = raw ? normalizeBarcodeInput(stripScannerAffixes(raw)) : "";
      const now = Date.now();
      if (normalized && (normalized !== lastCode || now - lastAt > 1200)) {
        lastCode = normalized;
        lastAt = now;
        onScan(normalized);
      }
    } catch {
      // Keep scanning; a single failed frame should not stop the session.
    }
    if (active) {
      window.requestAnimationFrame(() => {
        void tick();
      });
    }
  };

  void tick();

  return {
    result: { ok: true, message: "تم تشغيل مسح الكاميرا." },
    stop: () => {
      active = false;
      stream.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
    },
  };
}
