# Cashier: scan, line price, discount

For the tree that produces the live staging site. The repo has no cashier page, so
these notes travel with `src/scan.ts` and the invoice-page scan box on this branch.

## What the server already does (worker/api2.ts)

```ts
const invoiceTotals = (items, taxRate, discount) => {
  const subtotal = items.reduce((n, i) => n + i.qty * i.unit_price, 0);
  const tax = ((subtotal - discount) * taxRate) / 100;
  return { subtotal, tax, total: subtotal - discount + tax };
};
```

- `POST /api/invoices` takes `discount` as an amount in the invoice currency, not a
  percentage, and `tax_rate` per invoice.
- `PATCH /api/invoices/:id` accepts `discount` and `tax_rate` too.
- The 80 mm receipt already prints a الخصم row from `invoice.discount`, and prints no
  tax row when `tax_rate` is 0.

So the cashier only has to send the right numbers. No schema change.

## Rules the till must hold

1. One source of truth per render. Keep `items[]`, `discountType`, `discountValue` in
   state and derive everything else on every render:
   - `lineTotal = qty * unitPrice` (2 dp)
   - `subtotal = sum(lineTotal)`
   - `discountAmount = discountType === "percent" ? round2(subtotal * discountValue / 100) : discountValue`
   - `discountAmount = clamp(discountAmount, 0, subtotal)`
   - `total = subtotal - discountAmount` (the cashier is 0% tax; send `tax_rate: 0`)
   Never keep a stored total that a later edit can leave stale.
2. Send the amount, not the percentage: `POST /api/invoices { items, discount: discountAmount, tax_rate: 0, ... }`.
   Round the same way you display, so the receipt cannot disagree with the screen by a piastre.
3. No tax: the cashier must send `tax_rate: 0` explicitly. A discount must not make the
   server compute tax from a leftover default (the invoice form defaults to 14).
4. Percent is capped at 100; amount is capped at subtotal. Show the capped value, do not
   silently clamp behind the number he typed.

## Discount control

- A row under the items: a two-state chip (مبلغ / نسبة) and a numeric input.
- Show the working as its own line before the total:
  `الإجمالي الفرعي 1,375` / `الخصم (10%) −137.50` / `الإجمالي 1,237.50`.
- Clearing the discount sets it to 0 and removes the row.
- Keep it beside the total, not in a modal: he is standing at the till.

## Editable line price

- `unit_price` on a line is editable in place (same input style as quantity).
- Keep the catalogue price in the line as `cataloguePrice`; when it differs, show the
  catalogue price small under the field and a "رجّع السعر" reset that restores it.
- Line total and invoice total follow immediately; discount recomputes from the new subtotal.
- Stock still moves by `qty`, whatever the price.

## Proof to run before it ships

1. Scan two items, change one line price down, apply 10%: screen total, saved invoice
   total and the 80 mm receipt must show the same three numbers (subtotal, discount, total).
2. Apply a fixed 50 instead of the percent: same check.
3. Set a line price back with the reset: totals return to the catalogue arithmetic.
4. Open the saved invoice: الخصم row present, no tax row, status and stock as expected.
