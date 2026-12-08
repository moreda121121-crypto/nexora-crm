// ESC/POS label output for a thermal printer attached over USB (WebUSB) or a
// serial port (WebSerial). Chrome only, HTTPS only. The browser print path in
// LabelPrint.tsx stays the default; this is the faster option when the cable is
// plugged in and the driver would otherwise ask questions.

export type LabelData = {
  code: string;
  name: string;
  price: string;
  currency: string;
  sizes?: string;
  copies?: number;
};

const enc = new TextEncoder();

// ESC/POS printers only take single-byte code pages, so text that is not ASCII
// is dropped here rather than printed as garbage. The barcode itself is the
// machine-readable part and is always exact.
const ascii = (value: string) => value.replace(/[^\x20-\x7E]/g, "").trim();

export function buildLabelEscPos(label: LabelData): Uint8Array {
  const chunks: number[][] = [];
  const push = (...bytes: number[]) => chunks.push(bytes);
  const text = (value: string) => chunks.push(Array.from(enc.encode(ascii(value))));

  const copies = Math.max(1, Math.min(20, Math.trunc(label.copies || 1)));
  const data = `{B${label.code}`; // {B selects code set B for CODE128

  for (let i = 0; i < copies; i++) {
    push(0x1b, 0x40); // ESC @ reset
    push(0x1d, 0x57, 0x40, 0x02); // GS W 64,2: print area 576 dots = 72 mm on an 80 mm head
    push(0x1b, 0x61, 0x01); // center
    push(0x1d, 0x48, 0x02); // HRI below the barcode
    push(0x1d, 0x66, 0x00); // font A
    push(0x1d, 0x68, 0x60); // barcode height 96 dots
    push(0x1d, 0x77, 0x02); // module width 2
    push(0x1d, 0x6b, 0x49, data.length); // GS k 73 CODE128
    text(data);
    push(0x0a);
    text(label.name);
    push(0x0a);
    push(0x1b, 0x45, 0x01); // bold on for the price
    text(`${label.price} ${label.currency}`);
    push(0x1b, 0x45, 0x00);
    push(0x0a);
    if (label.sizes) {
      text(label.sizes);
      push(0x0a);
    }
    push(0x0a, 0x0a, 0x0a); // feed clear of the content
    push(0x1d, 0x56, 0x42, 0x00); // GS V 66 0: feed to the cutter and cut
  }
  return new Uint8Array(chunks.flat());
}

export const usbPrintSupported = () =>
  typeof navigator !== "undefined" && !!(navigator as any).usb?.requestDevice;

export const serialPrintSupported = () =>
  typeof navigator !== "undefined" && !!(navigator as any).serial?.requestPort;

export async function printViaUsb(bytes: Uint8Array): Promise<void> {
  const usb = (navigator as any).usb;
  if (!usb) throw new Error("usb_unavailable");
  // A receipt or label printer shows up as the USB printer class (7).
  const device = await usb.requestDevice({ filters: [{ classCode: 7 }] });
  await device.open();
  if (!device.configuration) await device.selectConfiguration(1);

  let interfaceNumber = -1;
  let endpoint = -1;
  for (const config of device.configurations) {
    for (const iface of config.interfaces) {
      const printerAlt = iface.alternates.find((alt: any) => alt.interfaceClass === 7);
      if (printerAlt) {
        interfaceNumber = iface.interfaceNumber;
        const bulkOut = printerAlt.endpoints.find((ep: any) => ep.direction === "out" && ep.type === "bulk");
        if (bulkOut) endpoint = bulkOut.endpointNumber;
      }
    }
  }
  if (interfaceNumber < 0 || endpoint < 0) {
    await device.close();
    throw new Error("no_printer_interface");
  }
  await device.claimInterface(interfaceNumber);
  await device.transferOut(endpoint, bytes);
  await device.close();
}

export async function printViaSerial(bytes: Uint8Array): Promise<void> {
  const serial = (navigator as any).serial;
  if (!serial) throw new Error("serial_unavailable");
  const port = await serial.requestPort();
  await port.open({ baudRate: 9600 });
  const writer = port.writable.getWriter();
  await writer.write(bytes);
  writer.releaseLock();
  await port.close();
}
