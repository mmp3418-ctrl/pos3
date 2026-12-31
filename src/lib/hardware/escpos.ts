const encoder = new TextEncoder();

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

export function escPosInitialize(): Uint8Array {
  return new Uint8Array([0x1b, 0x40]);
}

export function escPosAlign(mode: "left" | "center" | "right"): Uint8Array {
  const value = mode === "center" ? 1 : mode === "right" ? 2 : 0;
  return new Uint8Array([0x1b, 0x61, value]);
}

export function escPosBold(enabled: boolean): Uint8Array {
  return new Uint8Array([0x1b, 0x45, enabled ? 1 : 0]);
}

export function escPosText(value: string): Uint8Array {
  return encoder.encode(value);
}

export function escPosLine(value = ""): Uint8Array {
  return concat([escPosText(value), new Uint8Array([0x0a])]);
}

export function escPosCut(): Uint8Array {
  return new Uint8Array([0x1d, 0x56, 0x00]);
}

export function escPosDrawerKick(): Uint8Array {
  return new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]);
}

export function containsArabic(value: string): boolean {
  return /[\u0600-\u06FF]/.test(value);
}

export function buildEscPosReceipt(lines: string[]): Uint8Array {
  const body = lines.flatMap((line) => [escPosLine(line)]);
  return concat([
    escPosInitialize(),
    escPosAlign("center"),
    ...body,
    escPosLine(""),
    escPosCut(),
  ]);
}

export function buildTsplLabel(input: {
  name: string;
  barcode: string;
  priceLabel: string;
}): Uint8Array {
  const commands = [
    "SIZE 50 mm,30 mm",
    "GAP 2 mm,0",
    "CLS",
    `TEXT 20,20,"0",0,1,1,"${input.name.replace(/"/g, "")}"`,
    `TEXT 20,50,"0",0,1,1,"${input.priceLabel.replace(/"/g, "")}"`,
    `BARCODE 20,80,"128",60,1,0,2,2,"${input.barcode.replace(/"/g, "")}"`,
    "PRINT 1,1",
    "",
  ].join("\n");

  return encoder.encode(commands);
}
