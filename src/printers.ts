// The printers this build was set up against, recorded once so the next change
// does not have to guess the widths.
export type PrinterModel = {
  id: string;
  name: string;
  kind: "label" | "receipt";
  minWidthMm: number;
  maxWidthMm: number;
  dpi: number;
  escpos: boolean;
  drawer: boolean;
  note: string;
};

export const PRINTERS: PrinterModel[] = [
  {
    id: "xp-235b",
    name: "Xprinter XP-235B",
    kind: "label",
    minWidthMm: 20,
    maxWidthMm: 60,
    dpi: 203,
    escpos: true,
    drawer: false,
    note: "Thermal barcode printer, 20-60 mm, 203 DPI, USB, 101 mm/s.",
  },
  {
    id: "xp-s200m",
    name: "Xprinter XP-S200M",
    kind: "receipt",
    minWidthMm: 80,
    maxWidthMm: 80,
    dpi: 203,
    escpos: true,
    drawer: true,
    note: "80 mm receipt printer, 200 mm/s, RS232 + USB, ESC/POS, cash drawer port 24V/1A.",
  },
  {
    id: "xp-80",
    name: "Xprinter XP-80",
    kind: "receipt",
    minWidthMm: 80,
    maxWidthMm: 80,
    dpi: 203,
    escpos: true,
    drawer: true,
    note: "80 mm receipt printer recorded earlier; not the printer on the desk.",
  },
];

export const labelPrinters = () => PRINTERS.filter((p) => p.kind === "label");
export const printerById = (id: string) => PRINTERS.find((p) => p.id === id);
