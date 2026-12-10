import JsBarcode from "jsbarcode";
import { rasterizeCanvas } from "./escpos";
import { DOTS_PER_MM, labelGeometry } from "./labelGeometry";

// A label sent straight to the printer is drawn as pixels for the same reason a
// receipt is: text mode only carries single-byte code pages, so an Arabic
// product name would come out blank.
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
  const image = await barcodeImage(input.code);
  const modules = image ? Math.max(1, Math.round(image.width)) : 0;
  const geo = labelGeometry({
    widthMm: input.widthMm,
    heightMm: input.heightMm,
    modules: modules || 100,
    hasSecondName: Boolean(input.secondName),
  });
  const copies = Math.max(1, Math.min(20, Math.trunc(input.copies || 1)));

  const canvas = document.createElement("canvas");
  canvas.width = geo.width;
  canvas.height = geo.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no_canvas");

  const body: number[] = [0x1b, 0x40];
  for (let copy = 0; copy < copies; copy++) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, geo.width, geo.height);
    ctx.fillStyle = "#000000";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";

    let y = geo.nameTop;
    ctx.font = `bold ${geo.nameSize}px "Noto Naskh Arabic", "Segoe UI", Arial, sans-serif`;
    for (const line of wrap(ctx, input.name, geo.width - geo.pad * 2, geo.nameLines)) {
      ctx.fillText(line, geo.width / 2, y);
      y += Math.round(geo.nameSize * 1.15);
    }
    if (geo.showSecondName && input.secondName) {
      ctx.font = `${geo.secondSize}px "Noto Naskh Arabic", "Segoe UI", Arial, sans-serif`;
      ctx.fillText(input.secondName, geo.width / 2, y);
    }

    if (image) {
      ctx.imageSmoothingEnabled = false; // hard bar edges survive the 1-bit raster
      ctx.drawImage(image, geo.drawLeft, geo.barcodeTop, geo.drawWidth, geo.barcodeHeight);
    }

    ctx.fillStyle = "#000000";
    ctx.font = `bold ${geo.priceSize}px "Noto Naskh Arabic", "Segoe UI", Arial, sans-serif`;
    ctx.fillText(input.price, geo.width / 2, geo.priceTop);
    if (input.sizes) {
      ctx.font = `${geo.sizeSize}px "Noto Naskh Arabic", "Segoe UI", Arial, sans-serif`;
      ctx.fillText(input.sizes, geo.width / 2, geo.sizesTop);
    }

    body.push(...rasterizeCanvas(canvas));
    body.push(0x0a, 0x0a, 0x0a);
  }

  return new Uint8Array(body);
}

export const labelDotsPerMm = DOTS_PER_MM;
