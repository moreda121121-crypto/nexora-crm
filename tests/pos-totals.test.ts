// Guards the till arithmetic the receipt depends on: the screen, the saved invoice
// and the 80 mm paper must carry the same three numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tillTotals, lineTotal, discountFor } from "../src/posTotals.ts";

test("three scanned items add up the way the cashier shows them", () => {
  const t = tillTotals(
    [
      { qty: 1, unit_price: 1375 },
      { qty: 1, unit_price: 375 },
      { qty: 1, unit_price: 3550 },
    ],
    "amount",
    0
  );
  assert.equal(t.subtotal, 5300);
  assert.equal(t.discount, 0);
  assert.equal(t.total, 5300);
});

test("ten percent comes off the subtotal, not a stale total", () => {
  const items = [{ qty: 2, unit_price: 1375 }];
  assert.equal(tillTotals(items, "percent", 10).discount, 275);
  // price edited down to 1000 a piece: the discount must follow the new subtotal
  const edited = [{ qty: 2, unit_price: 1000 }];
  const after = tillTotals(edited, "percent", 10);
  assert.equal(after.subtotal, 2000);
  assert.equal(after.discount, 200);
  assert.equal(after.total, 1800);
});

test("a fixed discount larger than the sale is capped and says so", () => {
  const t = tillTotals([{ qty: 1, unit_price: 300 }], "amount", 500);
  assert.equal(t.discount, 300);
  assert.equal(t.total, 0);
  assert.equal(t.capped, true);
  assert.equal(t.shownValue, 300);
});

test("percent is capped at 100 and reports the cap", () => {
  const d = discountFor(1000, "percent", 130);
  assert.equal(d.amount, 1000);
  assert.equal(d.capped, true);
  assert.equal(d.shownValue, 100);
});

test("money rounds to the piastre, both on a line and on the discount", () => {
  assert.equal(lineTotal({ qty: 3, unit_price: 33.333 }), 100);
  const t = tillTotals([{ qty: 1, unit_price: 99.99 }], "percent", 33);
  assert.equal(t.discount, 33);
  assert.equal(t.total, 66.99);
});
