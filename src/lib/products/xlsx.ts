function readUint32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function readUint16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("المتصفح لا يدعم قراءة ملفات Excel المضغوطة.");
  }

  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

function findEocd(view: DataView, length: number): number {
  const min = Math.max(0, length - 22 - 65535);
  for (let offset = length - 22; offset >= min; offset -= 1) {
    if (readUint32(view, offset) === 0x06054b50) {
      return offset;
    }
  }
  return -1;
}

async function unzipEntries(buffer: ArrayBuffer): Promise<Map<string, string>> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const files = new Map<string, string>();
  const decoder = new TextDecoder("utf-8");
  const eocd = findEocd(view, bytes.length);

  const headers: Array<{ name: string; method: number; compressedSize: number; localOffset: number }> =
    [];

  if (eocd >= 0) {
    const count = readUint16(view, eocd + 10);
    let offset = readUint32(view, eocd + 16);
    for (let index = 0; index < count; index += 1) {
      if (readUint32(view, offset) !== 0x02014b50) {
        break;
      }
      const method = readUint16(view, offset + 10);
      const compressedSize = readUint32(view, offset + 20);
      const nameLength = readUint16(view, offset + 28);
      const extraLength = readUint16(view, offset + 30);
      const commentLength = readUint16(view, offset + 32);
      const localOffset = readUint32(view, offset + 42);
      const name = decoder.decode(bytes.slice(offset + 46, offset + 46 + nameLength));
      headers.push({ name, method, compressedSize, localOffset });
      offset += 46 + nameLength + extraLength + commentLength;
    }
  }

  if (headers.length === 0) {
    let offset = 0;
    while (offset + 30 <= bytes.length) {
      if (readUint32(view, offset) !== 0x04034b50) {
        break;
      }
      const method = readUint16(view, offset + 8);
      const compressedSize = readUint32(view, offset + 18);
      const nameLength = readUint16(view, offset + 26);
      const extraLength = readUint16(view, offset + 28);
      const name = decoder.decode(bytes.slice(offset + 30, offset + 30 + nameLength));
      headers.push({
        name,
        method,
        compressedSize,
        localOffset: offset,
      });
      offset = offset + 30 + nameLength + extraLength + compressedSize;
    }
  }

  for (const header of headers) {
    const local = header.localOffset;
    if (readUint32(view, local) !== 0x04034b50) {
      continue;
    }
    const nameLength = readUint16(view, local + 26);
    const extraLength = readUint16(view, local + 28);
    const dataStart = local + 30 + nameLength + extraLength;
    const compressed = bytes.slice(dataStart, dataStart + header.compressedSize);
    let content: Uint8Array;
    if (header.method === 0) {
      content = compressed;
    } else if (header.method === 8) {
      content = await inflateRaw(compressed);
    } else {
      continue;
    }
    files.set(header.name, decoder.decode(content));
  }

  return files;
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) {
    return [];
  }

  return [...xml.matchAll(/<si[\s\S]*?<\/si>/g)].map((match) => {
    const texts = [...match[0].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((part) =>
      decodeXml(part[1] ?? ""),
    );
    return texts.join("");
  });
}

function columnIndex(cellRef: string): number {
  const letters = cellRef.replace(/[0-9]/g, "");
  let index = 0;
  for (const letter of letters) {
    index = index * 26 + (letter.charCodeAt(0) - 64);
  }
  return Math.max(0, index - 1);
}

function parseSheet(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];

  for (const rowMatch of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const cellMatch of rowMatch[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cellMatch[1] ?? "";
      const body = cellMatch[2] ?? "";
      const ref = /r="([A-Z]+[0-9]+)"/.exec(attrs)?.[1] ?? "";
      const type = /t="([^"]+)"/.exec(attrs)?.[1] ?? "";
      const raw = /<v[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? "";
      const inline = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body)?.[1] ?? "";
      let value = decodeXml(raw || inline);
      if (type === "s") {
        value = shared[Number.parseInt(raw, 10)] ?? "";
      }
      const index = ref ? columnIndex(ref) : cells.length;
      cells[index] = value;
    }
    rows.push(cells.map((cell) => cell ?? ""));
  }

  return rows;
}

export async function parseXlsxTable(buffer: ArrayBuffer): Promise<string[][]> {
  const files = await unzipEntries(buffer);
  const sheet =
    files.get("xl/worksheets/sheet1.xml") ??
    [...files.entries()].find(([name]) => name.startsWith("xl/worksheets/sheet"))?.[1];

  if (!sheet) {
    throw new Error("تعذر قراءة ورقة العمل من ملف Excel.");
  }

  return parseSheet(sheet, parseSharedStrings(files.get("xl/sharedStrings.xml")));
}
