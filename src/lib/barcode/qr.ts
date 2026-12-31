const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);

(() => {
  let value = 1;
  for (let index = 0; index < 255; index += 1) {
    EXP[index] = value;
    LOG[value] = index;
    value <<= 1;
    if (value & 0x100) {
      value ^= 0x11d;
    }
  }
  for (let index = 255; index < 512; index += 1) {
    EXP[index] = EXP[index - 255];
  }
})();

const TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const EC_CODEWORDS_M = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const EC_BLOCKS_M = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const ALIGNMENT = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

function gfMul(left: number, right: number): number {
  if (left === 0 || right === 0) {
    return 0;
  }
  return EXP[LOG[left] + LOG[right]];
}

function rsGenerator(degree: number): number[] {
  let poly = [1];
  for (let index = 0; index < degree; index += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let coeff = 0; coeff < poly.length; coeff += 1) {
      next[coeff] ^= poly[coeff];
      next[coeff + 1] ^= gfMul(poly[coeff], EXP[index]);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: number[], degree: number): number[] {
  const generator = rsGenerator(degree);
  const remainder = new Array(degree).fill(0);

  for (const value of data) {
    const factor = value ^ remainder[0];
    remainder.shift();
    remainder.push(0);
    for (let index = 0; index < degree; index += 1) {
      remainder[index] ^= gfMul(generator[index + 1], factor);
    }
  }

  return remainder;
}

function chooseVersion(byteLength: number): number | null {
  for (let version = 1; version <= 10; version += 1) {
    const dataCodewords = TOTAL_CODEWORDS[version] - EC_CODEWORDS_M[version] * EC_BLOCKS_M[version];
    const headerBits = 4 + (version < 10 ? 8 : 16);
    const capacity = Math.floor((dataCodewords * 8 - headerBits) / 8);
    if (byteLength <= capacity) {
      return version;
    }
  }
  return null;
}

function encodeData(bytes: Uint8Array, version: number): number[] {
  const dataCodewords = TOTAL_CODEWORDS[version] - EC_CODEWORDS_M[version] * EC_BLOCKS_M[version];
  const bits: number[] = [];

  function pushBits(value: number, length: number) {
    for (let index = length - 1; index >= 0; index -= 1) {
      bits.push((value >> index) & 1);
    }
  }

  pushBits(0b0100, 4);
  pushBits(bytes.length, version < 10 ? 8 : 16);
  for (const value of bytes) {
    pushBits(value, 8);
  }

  const capacityBits = dataCodewords * 8;
  const terminator = Math.min(4, capacityBits - bits.length);
  for (let index = 0; index < terminator; index += 1) {
    bits.push(0);
  }
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords: number[] = [];
  for (let index = 0; index < bits.length; index += 8) {
    let value = 0;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value << 1) | bits[index + bit];
    }
    codewords.push(value);
  }

  const pads = [0xec, 0x11];
  let padIndex = 0;
  while (codewords.length < dataCodewords) {
    codewords.push(pads[padIndex % 2]);
    padIndex += 1;
  }

  return codewords;
}

function interleave(data: number[], version: number): number[] {
  const blockCount = EC_BLOCKS_M[version];
  const ecPerBlock = EC_CODEWORDS_M[version];
  const dataCodewords = data.length;
  const shortBlock = Math.floor(dataCodewords / blockCount);
  const longBlocks = dataCodewords % blockCount;
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;

  for (let block = 0; block < blockCount; block += 1) {
    const size = shortBlock + (block >= blockCount - longBlocks ? 1 : 0);
    const slice = data.slice(offset, offset + size);
    offset += size;
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, ecPerBlock));
  }

  const output: number[] = [];
  const maxData = Math.max(...dataBlocks.map((block) => block.length));
  for (let index = 0; index < maxData; index += 1) {
    for (const block of dataBlocks) {
      if (index < block.length) {
        output.push(block[index]);
      }
    }
  }
  for (let index = 0; index < ecPerBlock; index += 1) {
    for (const block of ecBlocks) {
      output.push(block[index]);
    }
  }
  return output;
}

function sizeFor(version: number): number {
  return 21 + (version - 1) * 4;
}

function createMatrix(size: number): Array<Array<boolean | null>> {
  return Array.from({ length: size }, () => Array<boolean | null>(size).fill(null));
}

function placeFinder(matrix: Array<Array<boolean | null>>, row: number, col: number) {
  for (let y = -1; y <= 7; y += 1) {
    for (let x = -1; x <= 7; x += 1) {
      const rr = row + y;
      const cc = col + x;
      if (rr < 0 || cc < 0 || rr >= matrix.length || cc >= matrix.length) {
        continue;
      }
      const inFinder = y >= 0 && y <= 6 && x >= 0 && x <= 6;
      const dark =
        inFinder &&
        (y === 0 || y === 6 || x === 0 || x === 6 || (y >= 2 && y <= 4 && x >= 2 && x <= 4));
      matrix[rr][cc] = dark;
    }
  }
}

function placeAlignment(matrix: Array<Array<boolean | null>>, version: number) {
  const positions = ALIGNMENT[version];
  for (const row of positions) {
    for (const col of positions) {
      if (matrix[row][col] !== null) {
        continue;
      }
      for (let y = -2; y <= 2; y += 1) {
        for (let x = -2; x <= 2; x += 1) {
          const dark = Math.max(Math.abs(x), Math.abs(y)) !== 1;
          matrix[row + y][col + x] = dark;
        }
      }
    }
  }
}

function reserveFormat(matrix: Array<Array<boolean | null>>) {
  const size = matrix.length;
  for (let index = 0; index < 9; index += 1) {
    if (matrix[8][index] === null) {
      matrix[8][index] = false;
    }
    if (matrix[index][8] === null) {
      matrix[index][8] = false;
    }
  }
  for (let index = 0; index < 8; index += 1) {
    if (matrix[8][size - 1 - index] === null) {
      matrix[8][size - 1 - index] = false;
    }
    if (matrix[size - 1 - index][8] === null) {
      matrix[size - 1 - index][8] = false;
    }
  }
  matrix[size - 8][8] = true;
}

function maskBit(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

function formatBits(mask: number): number {
  const data = (0b00 << 3) | mask; // ECC M = 00
  let bits = data << 10;
  const generator = 0b10100110111;
  for (let index = 14; index >= 10; index -= 1) {
    if ((bits >> index) & 1) {
      bits ^= generator << (index - 10);
    }
  }
  return ((data << 10) | bits) ^ 0b101010000010010;
}

function applyFormat(matrix: boolean[][], mask: number) {
  const bits = formatBits(mask);
  const size = matrix.length;
  const positionsA: Array<[number, number]> = [
    [8, 0],
    [8, 1],
    [8, 2],
    [8, 3],
    [8, 4],
    [8, 5],
    [8, 7],
    [8, 8],
    [7, 8],
    [5, 8],
    [4, 8],
    [3, 8],
    [2, 8],
    [1, 8],
    [0, 8],
  ];
  const positionsB: Array<[number, number]> = [
    [size - 1, 8],
    [size - 2, 8],
    [size - 3, 8],
    [size - 4, 8],
    [size - 5, 8],
    [size - 6, 8],
    [size - 7, 8],
    [8, size - 8],
    [8, size - 7],
    [8, size - 6],
    [8, size - 5],
    [8, size - 4],
    [8, size - 3],
    [8, size - 2],
    [8, size - 1],
  ];

  for (let index = 0; index < 15; index += 1) {
    const dark = ((bits >> (14 - index)) & 1) === 1;
    const [rowA, colA] = positionsA[index];
    const [rowB, colB] = positionsB[index];
    matrix[rowA][colA] = dark;
    matrix[rowB][colB] = dark;
  }
}

function placeData(matrix: Array<Array<boolean | null>>, codewords: number[]) {
  const size = matrix.length;
  const bits: number[] = [];
  for (const value of codewords) {
    for (let index = 7; index >= 0; index -= 1) {
      bits.push((value >> index) & 1);
    }
  }

  let bitIndex = 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) {
      col -= 1;
    }
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (const offset of [0, -1]) {
        const currentCol = col + offset;
        if (matrix[row][currentCol] !== null) {
          continue;
        }
        matrix[row][currentCol] = bits[bitIndex] === 1;
        bitIndex += 1;
      }
    }
    upward = !upward;
  }
}

function cloneFilled(matrix: Array<Array<boolean | null>>): boolean[][] {
  return matrix.map((row) => row.map((cell) => Boolean(cell)));
}

function applyMask(matrix: boolean[][], reserved: Array<Array<boolean | null>>, mask: number) {
  for (let row = 0; row < matrix.length; row += 1) {
    for (let col = 0; col < matrix.length; col += 1) {
      if (reserved[row][col] !== null) {
        continue;
      }
      if (maskBit(mask, row, col)) {
        matrix[row][col] = !matrix[row][col];
      }
    }
  }
}

function penalty(matrix: boolean[][]): number {
  const size = matrix.length;
  let score = 0;

  for (let row = 0; row < size; row += 1) {
    let run = 1;
    for (let col = 1; col < size; col += 1) {
      if (matrix[row][col] === matrix[row][col - 1]) {
        run += 1;
      } else {
        if (run >= 5) {
          score += 3 + (run - 5);
        }
        run = 1;
      }
    }
    if (run >= 5) {
      score += 3 + (run - 5);
    }
  }

  for (let col = 0; col < size; col += 1) {
    let run = 1;
    for (let row = 1; row < size; row += 1) {
      if (matrix[row][col] === matrix[row - 1][col]) {
        run += 1;
      } else {
        if (run >= 5) {
          score += 3 + (run - 5);
        }
        run = 1;
      }
    }
    if (run >= 5) {
      score += 3 + (run - 5);
    }
  }

  for (let row = 0; row < size - 1; row += 1) {
    for (let col = 0; col < size - 1; col += 1) {
      const value = matrix[row][col];
      if (
        value === matrix[row][col + 1] &&
        value === matrix[row + 1][col] &&
        value === matrix[row + 1][col + 1]
      ) {
        score += 3;
      }
    }
  }

  let dark = 0;
  for (const row of matrix) {
    for (const cell of row) {
      if (cell) {
        dark += 1;
      }
    }
  }
  const percent = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}

export function buildQrMatrix(value: string): boolean[][] | null {
  const bytes = new TextEncoder().encode(value);
  if (bytes.length === 0) {
    return null;
  }

  const version = chooseVersion(bytes.length);
  if (!version) {
    return null;
  }

  const data = encodeData(bytes, version);
  const codewords = interleave(data, version);
  const size = sizeFor(version);
  const reserved = createMatrix(size);

  placeFinder(reserved, 0, 0);
  placeFinder(reserved, 0, size - 7);
  placeFinder(reserved, size - 7, 0);

  for (let index = 8; index < size - 8; index += 1) {
    reserved[6][index] = index % 2 === 0;
    reserved[index][6] = index % 2 === 0;
  }

  placeAlignment(reserved, version);
  reserveFormat(reserved);
  placeData(reserved, codewords);

  let best: boolean[][] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = cloneFilled(reserved);
    applyMask(candidate, reserved, mask);
    applyFormat(candidate, mask);
    const score = penalty(candidate);
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }

  return best;
}
