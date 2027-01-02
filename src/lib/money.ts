export const MONEY_SCALE = 3;
const FACTOR = 1000;

export function toMinor(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") {
    return 0;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) {
      return null;
    }
    return toMinor(value.toFixed(MONEY_SCALE));
  }
  const raw = value.trim().replace(",", ".");
  if (!raw) {
    return 0;
  }
  if (!/^\d+(\.\d{0,3})?$/.test(raw)) {
    return null;
  }
  const [whole, fraction = ""] = raw.split(".");
  const minor = Number(whole) * FACTOR + Number((fraction + "000").slice(0, MONEY_SCALE));
  if (!Number.isSafeInteger(minor) || minor < 0) {
    return null;
  }
  return minor;
}

export function fromMinor(minor: number): string {
  const safe = Math.max(0, Math.trunc(minor));
  const whole = Math.trunc(safe / FACTOR);
  const fraction = String(safe % FACTOR).padStart(MONEY_SCALE, "0");
  return `${whole}.${fraction}`;
}

export function formatLyd(minor: number): string {
  return `${fromMinor(minor)} د.ل`;
}

export function formatLydSigned(minor: number): string {
  const safe = Math.trunc(minor);
  const formatted = fromMinor(Math.abs(safe));
  return `${safe < 0 ? "-" : ""}${formatted} د.ل`;
}
