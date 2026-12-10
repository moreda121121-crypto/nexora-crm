import { buildDrawerKick, printViaSerial, printViaUsb, serialPrintSupported, usbPrintSupported } from "./escpos";

// A receipt sent straight to the printer has to be a picture: ESC/POS text mode
// only takes single-byte code pages, which cannot carry Arabic. Drawing the
// receipt on a canvas lets the browser shape the Arabic and then the pixels go
// out as a raster block, so the same code prints Arabic and English.
const DOTS = 576; // 72 mm printable on an 80 mm head at 203 DPI

export type ReceiptLine = {
  text?: string;
  size?: number;
  bold?: boolean;
  align?: "left" | "center" | "right";
  gap?: number;
  // A hairline drawn as one solid row of dots. A dashed text rule reads as an
  // old receipt; a single-dot rule reads as a modern one.
  rule?: boolean;
};

export function buildReceiptEscPos(lines: ReceiptLine[]): Uint8Array {
  const measured = lines.map((line) => ({
    line,
    height: line.rule ? 14 : Math.round((line.size || 22) * 1.5) + (line.gap || 0),
  }));
  const height = measured.reduce((sum, row) => sum + row.height, 12) + 8;

  const canvas = document.createElement("canvas");
  canvas.width = DOTS;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no_canvas");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, DOTS, height);
  ctx.fillStyle = "#000000";
  ctx.textBaseline = "top";
  let y = 6;
  for (const row of measured) {
    if (row.line.rule) {
      ctx.fillRect(24, y + 5, DOTS - 48, 2);
      y += row.height;
      continue;
    }
    const size = row.line.size || 22;
    ctx.font = `${row.line.bold ? "bold " : ""}${size}px "Noto Naskh Arabic", "Segoe UI", Arial, sans-serif`;
    ctx.textAlign = row.line.align || "left";
    const x = row.line.align === "center" ? DOTS / 2 : row.line.align === "right" ? DOTS - 24 : 24;
    ctx.fillText(row.line.text || "", x, y);
    y += row.height;
  }

  const pixels = ctx.getImageData(0, 0, DOTS, height).data;
  const widthBytes = DOTS / 8;
  const body: number[] = [];
  for (let band = 0; band < height; band += 8) {
    body.push(0x1d, 0x76, 0x30, 0x00, widthBytes & 0xff, (widthBytes >> 8) & 0xff, 8, 0);
    for (let column = 0; column < widthBytes; column++) {
      for (let bit = 0; bit < 8; bit++) {
        const py = band + bit;
        let byte = 0;
        for (let k = 0; k < 8; k++) {
          const px = column * 8 + k;
          const dark = py < height && pixels[(py * DOTS + px) * 4] < 128;
          if (dark) byte |= 0x80 >> k;
        }
        body.push(byte);
      }
    }
  }

  return new Uint8Array([
    0x1b, 0x40, // reset
    ...buildDrawerKick(), // the drawer opens as the receipt starts
    ...body,
    0x0a, 0x0a, 0x0a,
    0x1d, 0x56, 0x42, 0x00, // feed and cut
  ]);
}

export async function printReceipt(lines: ReceiptLine[]): Promise<void> {
  const bytes = buildReceiptEscPos(lines);
  if (usbPrintSupported()) await printViaUsb(bytes);
  else if (serialPrintSupported()) await printViaSerial(bytes);
  else throw new Error("no_transport");
}

export const directPrintSupported = () => usbPrintSupported() || serialPrintSupported();
