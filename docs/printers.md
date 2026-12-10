# Printers this build is set up against

Recorded Dec 10, 2026 from the labels on the units.

| Model | Use | Width | Other |
| --- | --- | --- | --- |
| Xprinter XP-235B | Barcode labels | 20-60 mm | Thermal, 203 DPI, USB, 101 mm/s |
| Xprinter XP-S200M | 80 mm receipts | 80 mm | 200 mm/s, RS232 + USB, ESC/POS, cash drawer port 24V/1A |

Earlier notes in this repo name an "XP-80". That model is not on the desk; the
80 x 50 label preset used to carry its name and no longer does.

## What prints where

- **A4 invoice** - browser print dialog, `@page A4`, 14 mm margins. `/print/invoice/<id>?format=a4`.
- **80 mm receipt** - browser print dialog, `@page 80mm auto`, 4 mm margins. `/print/invoice/<id>?format=thermal`.
- **Barcode label** - browser print dialog at the exact sticker size, or ESC/POS straight to the printer over USB/WebSerial. `/print/label/<id>?w=<mm>&h=<mm>&copies=<n>`.

## Label width limit

The label dialog warns when the width is wider than the selected label printer
can take (60 mm for the XP-235B). The list lives in `src/printers.ts`.

## Cash drawer

The XP-S200M has a drawer port, but nothing in this build sends the ESC/POS
drawer kick (`ESC p 0 25 250`). Receipts go through the browser print dialog,
which only sends rasterised pages, not control bytes.
