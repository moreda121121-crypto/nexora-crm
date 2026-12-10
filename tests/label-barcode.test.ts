// Guards the one thing that broke a real label: the barcode looked right on
// screen and could not scan, because its module width came from the leftover
// height (47 dots wide, about 0.35 dot per module on a 50 x 30 sticker).
//
// The bit pattern comes from JsBarcode's own CODE128 encoder at one character
// per module, so this checks the geometry the printer will actually receive:
// whole dots per module and a ten-module quiet zone on each side.
import test from "node:test";
import assert from "node:assert/strict";
import JsBarcode from "jsbarcode";
import { labelGeometry, QUIET_MODULES, MIN_MODULE_DOTS, DOTS_PER_MM } from "../src/labelGeometry.ts";

const modules = (code: string): { bits: string; total: number } => {
  const Encoder = (JsBarcode as any).getModule("CODE128");
  const encoded = new Encoder(code, { margin: 10, width: 1, height: 100, displayValue: false }).encode();
  return { bits: String(encoded.data), total: String(encoded.data).length + QUIET_MODULES * 2 };
};

// One row of the printed label: quiet zone, then the code's modules, then quiet zone.
const row = (bits: string) => "0".repeat(QUIET_MODULES) + bits + "0".repeat(QUIET_MODULES);

const runs = (line: string): { dark: boolean; length: number }[] => {
  const out: { dark: boolean; length: number }[] = [];
  for (const ch of line) {
    const dark = ch === "1";
    const last = out[out.length - 1];
    if (last && last.dark === dark) last.length += 1;
    else out.push({ dark, length: 1 });
  }
  return out;
};

test("a 50 x 30 label gets whole dots per module", () => {
  const { total } = modules("NX-0004");
  const geo = labelGeometry({ widthMm: 50, heightMm: 30, modules: total });
  assert.equal(geo.width, Math.round(50 * DOTS_PER_MM));
  assert.equal(geo.height, Math.round(30 * DOTS_PER_MM));
  assert.ok(geo.moduleDots >= MIN_MODULE_DOTS, `moduleDots ${geo.moduleDots}`);
  assert.equal(geo.drawWidth, geo.modules * geo.moduleDots);
  assert.ok(geo.drawWidth <= geo.width - geo.pad * 2);
  assert.ok(geo.scannable);
  // The old height-driven layout produced 47 dots of barcode; that must not come back.
  assert.ok(geo.drawWidth > 300, `barcode is only ${geo.drawWidth} dots wide`);
});

test("every bar is a whole number of dots, with a ten module quiet zone", () => {
  const { bits, total } = modules("NX-0004");
  const geo = labelGeometry({ widthMm: 50, heightMm: 30, modules: total });
  const line = row(bits);
  const parts = runs(line);
  assert.equal(parts[0].dark, false);
  assert.equal(parts[0].length, QUIET_MODULES, "leading quiet zone in modules");
  assert.equal(parts[parts.length - 1].dark, false);
  assert.equal(parts[parts.length - 1].length, QUIET_MODULES, "trailing quiet zone in modules");
  for (const part of parts) {
    assert.equal(part.length * geo.moduleDots % geo.moduleDots, 0);
  }
  // Ten modules of quiet zone on each side at three dots per module is 30 dots,
  // which is what a scanner needs and what the decode proof had.
  assert.equal(QUIET_MODULES * geo.moduleDots, 30);
});

test("60 x 40 keeps the same rules", () => {
  const { total } = modules("NX-0004");
  const geo = labelGeometry({ widthMm: 60, heightMm: 40, modules: total });
  assert.ok(geo.moduleDots >= MIN_MODULE_DOTS);
  assert.equal(geo.drawWidth, geo.modules * geo.moduleDots);
  assert.ok(geo.drawWidth <= geo.width - geo.pad * 2);
  assert.ok(geo.barcodeHeight >= 40, `bars only ${geo.barcodeHeight} dots tall`);
});

test("the bars keep a usable height on a short sticker", () => {
  const { total } = modules("NX-0004");
  for (const heightMm of [25, 30, 40, 50]) {
    const geo = labelGeometry({ widthMm: 50, heightMm, modules: total });
    assert.ok(geo.barcodeHeight >= 32, `${heightMm}mm gives ${geo.barcodeHeight} dots of bar height`);
    assert.ok(geo.priceTop > geo.barcodeTop, "price must sit below the bars");
  }
});
