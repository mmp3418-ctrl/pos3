import assert from "node:assert/strict";
import test from "node:test";

import { catalogToCsv, parseCsv, rowsToCatalogImport, sanitizeSpreadsheetCell } from "./csv";

test("parses quoted CSV rows and maps Arabic headers", () => {
  const table = parseCsv('الاسم,سعر البيع,سعر الجملة,الباركود,المخزون\n"حليب, كامل",1.500,1.200,2001,4');
  const mapped = rowsToCatalogImport(table);
  assert.equal(mapped.errors.length, 0);
  assert.equal(mapped.rows[0]?.name, "حليب, كامل");
  assert.equal(mapped.rows[0]?.wholesale_price, "1.200");
});

test("rejects files without name and price columns", () => {
  const mapped = rowsToCatalogImport([["foo"], ["bar"]]);
  assert.equal(mapped.rows.length, 0);
  assert.match(mapped.errors[0] ?? "", /الاسم/);
});

test("prefixes spreadsheet formula cells on export", () => {
  assert.equal(sanitizeSpreadsheetCell("=1+1"), "'=1+1");
  const csv = catalogToCsv([
    {
      name: "=CMD",
      price: "1.000",
      wholesale_price: "0.800",
      barcode: "2001",
      stock_qty: "2",
    },
  ]);
  assert.match(csv, /"'=CMD"/);
});
