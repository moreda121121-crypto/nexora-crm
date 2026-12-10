// The till's arithmetic, in one place so the screen, the saved invoice and the
// 80 mm receipt cannot drift apart. The server computes
//   subtotal = sum(qty * unit_price); tax = (subtotal - discount) * tax_rate / 100
//   total = subtotal - discount + tax
// so the cashier sends a discount AMOUNT, and this module produces exactly the
// numbers it shows.
export type DiscountType = "amount" | "percent";

export type TillLine = { qty: number; unit_price: number };

const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export function lineTotal(line: TillLine): number {
  return round2(Number(line.qty || 0) * Number(line.unit_price || 0));
}

export function subtotalOf(items: TillLine[]): number {
  return round2(items.reduce((sum, line) => sum + lineTotal(line), 0));
}

// A percentage is his choice on screen, an amount is what the invoice stores.
// The cap is returned too, so the till can show the number it actually applied
// instead of clamping behind the figure he typed.
export function discountFor(
  subtotal: number,
  type: DiscountType,
  value: number
): { amount: number; capped: boolean; shownValue: number } {
  const raw = Number(value) || 0;
  const safe = Math.max(0, raw);
  if (type === "percent") {
    const percent = Math.min(100, safe);
    return {
      amount: round2((subtotal * percent) / 100),
      capped: safe > 100,
      shownValue: percent,
    };
  }
  const amount = Math.min(subtotal, safe);
  return { amount: round2(amount), capped: safe > subtotal, shownValue: round2(amount) };
}

export function tillTotals(
  items: TillLine[],
  type: DiscountType,
  value: number
): { subtotal: number; discount: number; total: number; capped: boolean; shownValue: number } {
  const subtotal = subtotalOf(items);
  const { amount, capped, shownValue } = discountFor(subtotal, type, value);
  return { subtotal, discount: amount, total: round2(subtotal - amount), capped, shownValue };
}
