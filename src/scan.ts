import { useEffect, useRef } from "react";

// A barcode gun in keyboard mode is a keyboard: it types the digits of the label
// as fast keystrokes and ends with Enter. Whatever has focus receives them, so a
// scan only works if a scan box happens to be focused - which is how a scan on
// the new-invoice page used to disappear into nothing.
//
// This listens on the document instead. A burst of fast characters followed by
// Enter is a scan wherever the cursor is. Typing into a real field is left alone:
// the cashier's own scan box, a description, a search box - all keep their keys,
// because a person types slower than the burst window and the field is editable.
const BURST_GAP_MS = 90;
const MIN_LENGTH = 4;

// A field that is itself a scan box answers the scan itself, so the document
// listener stays out of its way; every other field still gets the scan, because a
// gun types into whatever has focus and a code in a description box is a lost sale.
const isScanBox = (target: EventTarget | null): boolean => {
  const node = target as HTMLElement | null;
  return !!node && node.getAttribute && node.getAttribute("data-scan-box") === "1";
};

export function useBarcodeScan(onCode: (code: string) => void) {
  const handler = useRef(onCode);
  handler.current = onCode;

  useEffect(() => {
    let buffer = "";
    let last = 0;

    const flush = () => {
      const code = buffer.trim();
      buffer = "";
      if (code.length >= MIN_LENGTH) handler.current(code);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const now = Date.now();
      if (now - last > BURST_GAP_MS) buffer = "";
      last = now;

      if (event.key === "Enter") {
        if (isScanBox(event.target)) {
          buffer = "";
          return;
        }
        if (buffer) {
          event.preventDefault();
          flush();
        }
        return;
      }
      if (event.key.length === 1) {
        if (isScanBox(event.target)) return;
        buffer += event.key;
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);
}
