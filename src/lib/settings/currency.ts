const FALLBACK_CURRENCY = "LYD";

const SYMBOLS: Record<string, string> = {
  "د.ل": "LYD",
  دل: "LYD",
  "دينار ليبي": "LYD",
  "ج.م": "EGP",
  "ر.س": "SAR",
  "د.إ": "AED",
  "د.ك": "KWD",
  "ر.ق": "QAR",
  "د.ب": "BHD",
  "ر.ع": "OMR",
  "د.أ": "JOD",
  "د.ع": "IQD",
  "د.ت": "TND",
  "د.ج": "DZD",
  "د.م": "MAD",
  $: "USD",
  "€": "EUR",
};

/** An ISO currency code for a stored code or symbol; Intl rejects anything else. */
export function normalizeCurrencyCode(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (/^[A-Za-z]{3}$/.test(raw)) {
    return raw.toUpperCase();
  }
  return SYMBOLS[raw] ?? SYMBOLS[raw.replace(/[\s\u200e\u200f]/g, "").replace(/\.$/, "")] ?? FALLBACK_CURRENCY;
}
