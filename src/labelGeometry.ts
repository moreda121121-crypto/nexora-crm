// Label geometry for a 203 DPI thermal head (8 dots per mm).
//
// The barcode module width is the part that matters. A first version sized the
// barcode by the height left over on a 50 x 30 mm sticker and got a 47 dot wide
// barcode, about 0.35 dot per module: it looked right on screen and no scanner
// could read it. So the width comes from the sticker, and each module is snapped
// to a whole number of dots, because the head prints dots 1:1 and a module that
// lands on 3.04 dots comes out as a mix of 3 and 4 dots.
export const DOTS_PER_MM = 203 / 25.4;
export const QUIET_MODULES = 10;
export const MIN_MODULE_DOTS = 2;

export type LabelGeometry = {
  width: number;
  height: number;
  pad: number;
  nameSize: number;
  secondSize: number;
  priceSize: number;
  sizeSize: number;
  nameTop: number;
  nameLines: number;
  barcodeTop: number;
  barcodeHeight: number;
  priceTop: number;
  sizesTop: number;
  modules: number;
  moduleDots: number;
  drawWidth: number;
  drawLeft: number;
  showSecondName: boolean;
  scannable: boolean;
};

export function labelGeometry(input: {
  widthMm: number;
  heightMm: number;
  modules: number;
  hasSecondName?: boolean;
}): LabelGeometry {
  const width = Math.max(8, Math.round(input.widthMm * DOTS_PER_MM));
  const height = Math.max(8, Math.round(input.heightMm * DOTS_PER_MM));
  const pad = Math.round(width * 0.04);
  const nameSize = Math.max(10, Math.round(height * 0.13));
  const secondSize = Math.max(9, Math.round(height * 0.1));
  const priceSize = Math.max(11, Math.round(height * 0.17));
  const sizeSize = Math.max(8, Math.round(height * 0.09));
  // A short sticker carries one name line so the bars keep their height.
  const showSecondName = Boolean(input.hasSecondName) && input.heightMm >= 35;
  const nameLines = 2;

  const nameTop = Math.round(height * 0.05);
  const nameBlock = Math.round(nameSize * 1.15 * nameLines) + (showSecondName ? Math.round(secondSize * 1.2) : 0);
  const barcodeTop = nameTop + nameBlock + Math.round(height * 0.02);

  const sizesTop = height - Math.round(height * 0.04) - Math.round(sizeSize * 1.3);
  const priceTop = sizesTop - Math.round(priceSize * 1.25);
  const barcodeHeight = Math.max(8, priceTop - barcodeTop - Math.round(height * 0.02));

  const modules = Math.max(1, Math.round(input.modules));
  const moduleDots = Math.max(1, Math.floor((width - pad * 2) / modules));
  const drawWidth = Math.min(width - pad * 2, modules * moduleDots);
  const drawLeft = Math.round((width - drawWidth) / 2);

  return {
    width, height, pad, nameSize, secondSize, priceSize, sizeSize,
    nameTop, nameLines, barcodeTop, barcodeHeight, priceTop, sizesTop,
    modules, moduleDots, drawWidth, drawLeft, showSecondName,
    // Whole dots per module plus the ten-module quiet zone on each side, which
    // is what a scanner needs and what the decode proof checks.
    scannable: moduleDots >= MIN_MODULE_DOTS && modules > 2 * QUIET_MODULES,
  };
}
