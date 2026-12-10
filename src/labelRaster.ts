import JsBarcode from "jsbarcode";
import { rasterizeCanvas } from "./escpos";

// A label sent straight to the printer is drawn as pixels for the same reason a
// receipt is: text mode only carries single-byte code pages, so an Arabic
// product name would come out blank. 203 DPI is 8 dots per mm.
const DOTS_PER_MM = 203 / 25.4;

export type LabelRasterInput = {
  code: string;
  name: string;
  secondName?: string;
  price: string;
  sizes?: string;
  copies?: number;
  widthMm: number;
  heightMm: number;
};

const barcodeImage = async (code: string): Promise<HTMLImageElement | null> => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  try {
    JsBarcode(svg, code, {
      format: "CODE128",
      displayValue: false,
      margin: 10, // ten modules of quiet zone on each side
      width: 1,
      height: 100,
      background: "#ffffff",
      lineColor: "#000000",
    });
  } catch {
    return null;
  }
  const xml = new XMLSerializer().serializeToString(svg);
  const image = new Image();
  const loaded = new Promise<boolean>((resolve) => {
    image.onload = () => resolve(true);
    image.onerror = () => resolve(false);
  });
  image.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(xml)));
  return (await loaded) ? image : null;
};

const wrap = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] => {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next;
    } else {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
};

export async function buildLabelRaster(input: LabelRasterInput): Promise<Uint8Array> {
  const width = Math.max(8, Math.round(input.widthMm * DOTS_PER_MM));
  const height = Math.max(8, Math.round(input.heightMm * DOTS_PER_MM));
  const copies = Math.max(1, Math.min(20, Math.trunc(input.copies || 1)));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no_canvas");

  const pad = Math.round(width * 0.04);
  const nameSize = Math.max(10, Math.round(height * 0.13));
  const secondSize = Math.max(9, Math.round(height * 0.1));
  const priceSize = Math.max(11, Math.round(height * 0.17));
  const sizeSize = Math.max(8, Math.round(height * 0.09));
  // A short sticker only carries one name line, so the bars keep the height a
  // scanner needs.
  const showSecondName = Boolean(input.secondName) && input.heightMm >= 35;

  const image = await barcodeImage(input.code);
  const body: number[] = [0x1b, 0x40];

  for (let copy = 0; copy < copies; copy++) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#000000";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";

    // Name block, top.
    let y = Math.round(height * 0.05);
    ctx.font = `bold ${nameSize}px "Noto Naskh Arabic", "Segoe UI", Arial, sans-serif`;
    for (const line of wrap(ctx, input.name, width - pad * 2, 2)) {
      ctx.fillText(line, width / 2, y);
      y += Math.round(nameSize * 1.15);
    }
    if (showSecondName && input.secondName) {
      ctx.font = `${secondSize}px "Noto Naskh Arabic", "Segoe UI", Arial, sans-serif`;
      ctx.fillText(input.secondName, width / 2, y);
      y += Math.round(secondSize * 1.2);
    }

    // Price and sizes, bottom, measured first so the barcode gets what is left.
    let bottom = height - Math.round(height * 0.04);
    if (input.sizes) bottom -= Math.round(sizeSize * 1.3);
    const priceTop = bottom - Math.round(priceSize * 1.25);

    const barcodeTop = y + Math.round(height * 0.02);
    const barcodeHeight = Math.max(8, priceTop - barcodeTop - Math.round(height * 0.02));
    if (image) {
      // The bars are stretched vertically on purpose: the module width has to
      // come from the sticker width, or a 50 mm label ends up with a barcode
      // narrower than the head can resolve.
      // Whole dots per module: a thermal head prints dots 1:1, so a module that
      // lands on 3.04 dots comes out as a mix of 3 and 4 and scans badly.
      const modules = Math.max(1, Math.round(image.width));
      const moduleDots = Math.max(1, Math.floor((width - pad * 2) / modules));
      const drawWidth = Math.min(width - pad * 2, modules * moduleDots);
      ctx.imageSmoothingEnabled = false; // hard bar edges survive the 1-bit raster
      ctx.drawImage(image, (width - drawWidth) / 2, barcodeTop, drawWidth, barcodeHeight);
    }

    ctx.font = `bold ${priceSize}px "Noto Naskh Arabic", "Segoe UI", Arial, sans-serif`;
    ctx.fillText(`${input.price}`, width / 2, priceTop);
    if (input.sizes) {
      ctx.font = `${sizeSize}px "Noto Naskh Arabic", "Segoe UI", Arial, sans-serif`;
      ctx.fillText(input.sizes, width / 2, bottom);
    }

    body.push(...rasterizeCanvas(canvas));
    body.push(0x0a, 0x0a, 0x0a);
  }

  return new Uint8Array(body);
}
