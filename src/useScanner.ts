import { useEffect, useRef } from "react";

// A barcode scanner in keyboard mode is a very fast typist: it types the whole
// code in a few milliseconds per key and finishes with Enter. Nobody types at
// that speed, so a burst that fast is a scan and a slow one is a person.
const BURST_MS = 40;
const MIN_LENGTH = 4;

const isTextField = (el: Element | null) => {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable;
};

// Screen-wide fallback for a scanner that fires while no scan box has focus.
// It stays out of the way whenever the cashier is typing in any field, so a
// price or a customer name can never be mistaken for a code.
export function useScanner(onScan: (code: string) => void, enabled = true) {
  const buffer = useRef("");
  const lastKey = useRef(0);
  const handler = useRef(onScan);
  handler.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const now = Date.now();
      if (isTextField(document.activeElement)) {
        buffer.current = "";
        lastKey.current = now;
        return;
      }
      if (event.key === "Enter") {
        const code = buffer.current;
        buffer.current = "";
        lastKey.current = now;
        if (code.length >= MIN_LENGTH) {
          event.preventDefault();
          handler.current(code);
        }
        return;
      }
      if (event.key.length !== 1) return;
      if (now - lastKey.current > BURST_MS) buffer.current = "";
      buffer.current += event.key;
      lastKey.current = now;
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [enabled]);
}
