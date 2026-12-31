import assert from "node:assert/strict";
import test from "node:test";

import { buildQrMatrix } from "./qr";

test("buildQrMatrix returns a square matrix with finder patterns", () => {
  const matrix = buildQrMatrix("2001234567890");
  assert.ok(matrix);
  assert.equal(matrix?.length, matrix?.[0]?.length);
  assert.equal(matrix?.[0]?.[0], true);
  assert.equal(matrix?.[0]?.[6], true);
  assert.equal(matrix?.[3]?.[3], true);
});
