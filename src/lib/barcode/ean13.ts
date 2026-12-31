const LEFT_ODD = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];

const LEFT_EVEN = [
  "0100111",
  "0110011",
  "0011011",
  "0100001",
  "0011101",
  "0111001",
  "0000101",
  "0010001",
  "0001001",
  "0010111",
];

const RIGHT = [
  "1110010",
  "1100110",
  "1101100",
  "1000010",
  "1011100",
  "1001110",
  "1010000",
  "1000100",
  "1001000",
  "1110100",
];

const PARITY = [
  "LLLLLL",
  "LLGLGG",
  "LLGGLG",
  "LLGGGL",
  "LGLLGG",
  "LGGLLG",
  "LGGGLL",
  "LGLGLG",
  "LGLGGL",
  "LGGLGL",
];

export type Ean13Normalization = {
  value: string;
  source: "exact" | "checksum" | "fallback";
};

function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

export function ean13Checksum(twelveDigits: string): string {
  if (!/^\d{12}$/.test(twelveDigits)) {
    throw new Error("EAN-13 checksum requires 12 digits.");
  }

  let sum = 0;
  for (let index = 0; index < 12; index += 1) {
    const digit = Number(twelveDigits[index]);
    sum += index % 2 === 0 ? digit : digit * 3;
  }

  return String((10 - (sum % 10)) % 10);
}

export function isValidEan13(value: string): boolean {
  if (!/^\d{13}$/.test(value)) {
    return false;
  }

  return ean13Checksum(value.slice(0, 12)) === value[12];
}

function fallbackTwelve(value: string): string {
  const digits = digitsOnly(value);
  if (digits.length >= 12) {
    return digits.slice(0, 12);
  }

  let hash = 0;
  for (const char of value) {
    hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  }

  const padded = `${digits}${hash.toString().padStart(12, "0")}`.slice(0, 12);
  return padded.padStart(12, "0");
}

export function normalizeEan13(value: string): Ean13Normalization {
  const digits = digitsOnly(value);

  if (digits.length === 13 && isValidEan13(digits)) {
    return { value: digits, source: "exact" };
  }

  if (digits.length === 12) {
    return { value: `${digits}${ean13Checksum(digits)}`, source: "checksum" };
  }

  if (digits.length === 13) {
    const twelve = digits.slice(0, 12);
    return { value: `${twelve}${ean13Checksum(twelve)}`, source: "checksum" };
  }

  const twelve = fallbackTwelve(value);
  return { value: `${twelve}${ean13Checksum(twelve)}`, source: "fallback" };
}

export function buildEan13Bars(value: string): {
  bars: Array<{ x: number; width: number }>;
  width: number;
  value: string;
} {
  const normalized = normalizeEan13(value);
  const digits = normalized.value;
  const first = Number(digits[0]);
  const parity = PARITY[first] ?? PARITY[0];
  const modules: string[] = ["101"];

  for (let index = 1; index <= 6; index += 1) {
    const digit = Number(digits[index]);
    modules.push(parity[index - 1] === "G" ? LEFT_EVEN[digit] : LEFT_ODD[digit]);
  }

  modules.push("01010");

  for (let index = 7; index <= 12; index += 1) {
    modules.push(RIGHT[Number(digits[index])]);
  }

  modules.push("101");

  const pattern = modules.join("");
  const bars: Array<{ x: number; width: number }> = [];
  let x = 0;

  while (x < pattern.length) {
    if (pattern[x] === "1") {
      let width = 1;
      while (pattern[x + width] === "1") {
        width += 1;
      }
      bars.push({ x, width });
      x += width;
    } else {
      x += 1;
    }
  }

  return { bars, width: pattern.length, value: digits };
}
