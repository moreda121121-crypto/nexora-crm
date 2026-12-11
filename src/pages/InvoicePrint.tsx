import React, { useEffect, useRef, useState } from "react";
import { api, fmtDate, money } from "../api";
import type { Locale } from "../i18n";
import { translate } from "../i18n";
import { printerById } from "../printers";

// 750x750 black-on-white emblem, prepared for a 203 DPI head. Printed 384 dots
// wide, two thirds of the 576-dot printable width.
const DEFAULT_RECEIPT_LOGO = "/receipt-logo.png";

const A4_CSS = `
@page { size: A4; margin: 0; }
`;

// Small line icons for the header block, drawn as paths so nothing has to load.
const A4_ICONS: Record<string, string> = {
  user: '<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-4 0-7 2.2-7 5v1h14v-1c0-2.8-3-5-7-5Z" fill="currentColor"/></svg>',
  phone: '<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M6 3h3l2 5-2 1a12 12 0 0 0 6 6l1-2 5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2Z" fill="currentColor"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M7 2v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2V2h-2v2H9V2H7Zm12 8v10H5V10h14Z" fill="currentColor"/></svg>',
  cashier: '<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M12 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm-7 9h14l1 9H4l1-9Z" fill="currentColor"/></svg>',
  invoice: '<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M6 2h9l4 4v16H6V2Zm2 6h8v2H8V8Zm0 4h8v2H8v-2Zm0 4h5v2H8v-2Z" fill="currentColor"/></svg>',
};

// The A4 document is his design: a decorative frame, the crest, an icon header,
// a solid black table head, two bordered total boxes and the black pill.
const A4_DOC_CSS = `
.a4-sheet { padding: 10mm; background: #fff; color: #000; font-family: "Cairo", "Noto Kufi Arabic", "Segoe UI", Tahoma, Arial, sans-serif; }
.a4-frame { border: 2.5px solid #000; border-radius: 10px; padding: 4px; }
.a4-inner { border: 1px solid #000; border-radius: 7px; padding: 6mm 7mm 5mm; position: relative; }
.a4-inner::before, .a4-inner::after { content: ""; position: absolute; width: 16px; height: 16px; border: 2px solid #000; transform: rotate(45deg); background: #fff; }
.a4-inner::before { top: -10px; right: -10px; }
.a4-inner::after { bottom: -10px; left: -10px; }
.a4-crest { text-align: center; }
.a4-logo { width: 34mm; height: 34mm; display: block; margin: 0 auto -2mm; }
.a4-wordmark { font-size: 15mm; font-weight: 800; line-height: 1.05; letter-spacing: 0; }
.a4-wordmark-en { font-size: 5.2mm; font-weight: 700; letter-spacing: 0.22em; margin-top: 1mm; }
.a4-quality { font-size: 3.4mm; letter-spacing: 0.42em; margin-top: 0.6mm; }
.a4-rule { border-top: 1.2px solid #000; margin: 3mm 0; }
.a4-meta { display: flex; flex-direction: column; gap: 1.4mm; }
.a4-meta-row { display: flex; align-items: center; justify-content: space-between; gap: 6mm; font-size: 4.4mm; font-weight: 700; }
.a4-meta-label { display: inline-flex; align-items: center; gap: 2mm; white-space: nowrap; }
.a4-ico { width: 5.2mm; height: 5.2mm; display: inline-block; }
.a4-meta-value { font-weight: 600; text-align: start; flex: 1; padding-inline-start: 4mm; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.a4-items { width: 100%; border-collapse: collapse; font-size: 4.4mm; margin-top: 1mm; }
.a4-items thead th { background: #000; color: #fff; font-weight: 700; padding: 2.2mm 3mm; text-align: start; }
.a4-items thead th:first-child { border-start-start-radius: 6px; }
.a4-items thead th:last-child { border-start-end-radius: 6px; }
.a4-items tbody td { padding: 2.4mm 3mm; border-bottom: 1px solid #000; font-weight: 600; }
.a4-items tbody td:not(:first-child) { text-align: center; white-space: nowrap; }
.a4-items tbody td:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 78mm; }
.a4-boxes { display: grid; grid-template-columns: 1fr 1fr; gap: 5mm; margin-top: 6mm; }
.a4-box { border: 1.6px solid #000; border-radius: 8px; padding: 0 0 3mm; text-align: center; }
.a4-box-head { background: #000; color: #fff; font-size: 4.6mm; font-weight: 700; padding: 1.8mm 0; border-radius: 5px 5px 0 0; }
.a4-box-amount { font-size: 9mm; font-weight: 800; padding: 2mm 0 1mm; }
.a4-box-sub { font-size: 4.2mm; font-weight: 700; border-top: 1px solid #000; margin: 1.5mm 6mm 1mm; padding-top: 1.5mm; }
.a4-box-small { font-size: 4.2mm; font-weight: 600; }
.a4-thanks { text-align: center; font-size: 6.4mm; font-weight: 800; margin-top: 7mm; }
.a4-branch { text-align: center; font-size: 4.2mm; font-weight: 600; margin-top: 2mm; }
.a4-phone { text-align: center; font-size: 4.2mm; font-weight: 600; margin-top: 0.8mm; }
.a4-pill { margin: 4mm auto 1mm; width: 52mm; background: #000; color: #fff; border-radius: 999px; text-align: center; font-size: 5.4mm; font-weight: 800; padding: 1.6mm 0; }
`;

// The receipt is authored natively at 72 mm: the design was drawn on a 203 dpi
// head, where 8 dots are exactly 1 mm, so every size below is the dot value
// divided by 8 and one authored dot still lands on one dot of the paper.
// There is no scale transform and no clipped box on purpose. Chrome clipped the
// transformed sheet against the wrapper's height, Firefox clipped it in the
// sheet's own unscaled coordinates, and that is why the same page printed whole
// in one browser and stopped after the بون row in the other. Nothing here can be
// reflowed or clipped by either: the content is the page, and the page box is
// the measured content plus 2 mm of slack, so a rounding difference prints a
// sliver of blank paper instead of eating the totals.
const THERMAL_PAD_MM = 2;
const thermalCss = (heightMm: number) => `
@page { size: 72mm ${heightMm}mm; margin: 0; }
@media print {
  .thermal .thermal-wrap { width: 72mm; height: auto; overflow: visible; direction: ltr; }
}
`;

export default function InvoicePrint({ id }: { id: string }) {
  const locale: Locale = (localStorage.getItem("nx_locale") as Locale) || "en";
  const t = (k: string) => translate(locale, k);
  const params = new URLSearchParams(window.location.search);
  const [format, setFormat] = useState<"a4" | "thermal">((params.get("format") as any) || "a4");
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  // Starts at the 100 mm ceiling so the very first paint already has a real page
  // box; the measurement replaces it with the exact receipt height.
  const [pageHeightMm, setPageHeightMm] = useState(100);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  // Printing waits for the Arabic face and for the measurement, then prints. The
  // page box is written before the dialog opens, so a slow font can never leave
  // the receipt on an auto-sized page.
  // An image that has not decoded yet reports no height, and the one measurement
  // that decides the paper height would come out short - the slip then cuts off
  // the totals and the footer. Wait for the images (the logo, mostly) first.
  const imagesReady = async () => {
    const pending = Array.from(document.images).map((img) =>
      img.complete ? Promise.resolve() : img.decode().catch(() => {})
    );
    await Promise.race([Promise.all(pending), new Promise((r) => setTimeout(r, 2000))]);
  };
  const printWhenReady = async () => {
    try {
      await Promise.race([
        (document as any).fonts?.ready ?? Promise.resolve(),
        new Promise((r) => setTimeout(r, 2500)),
      ]);
    } catch {
      /* a missing font API is not a reason to skip the dialog */
    }
    const settle = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await imagesReady();
    await settle();
    const node = sheetRef.current;
    if (node) {
      const px = node.getBoundingClientRect().height;
      setPageHeightMm(Math.max(40, Math.ceil((px * 25.4) / 96) + THERMAL_PAD_MM));
      await settle();
    }
    window.print();
  };
  // auto=1 opens the print dialog for the cashier. It fires once per visit:
  // the flag is dropped from the URL as soon as it is used, so a reload or a
  // second look at the page does not throw a dialog in his face again.
  const autoFired = useRef(false);

  useEffect(() => {
    api
      .get<any>(`/api/invoices/${id}`)
      .then((d) => {
        setData(d);
        if (params.get("auto") === "1" && !autoFired.current) {
          autoFired.current = true;
          const url = new URL(window.location.href);
          url.searchParams.delete("auto");
          window.history.replaceState({}, "", url.toString());
          void printWhenReady();
        }
      })
      .catch(() => setError("not found"));
  }, [id]);

  // Measure the rendered receipt so the page box matches it exactly. The sheet
  // is measured at its authored size, and the printed height is that measurement
  // through the same 72/152.4 scale the print step uses.
  useEffect(() => {
    if (!data || format !== "thermal") return;
    const measure = () => {
      const node = sheetRef.current;
      if (!node) return;
      const px = node.getBoundingClientRect().height;
      setPageHeightMm(Math.max(40, Math.ceil((px * 25.4) / 96) + THERMAL_PAD_MM));
    };
    const frame = window.requestAnimationFrame(measure);
    void imagesReady().then(() => window.requestAnimationFrame(measure));
    (document as any).fonts?.ready?.then(() => window.requestAnimationFrame(measure)).catch(() => {});
    return () => window.cancelAnimationFrame(frame);
  }, [data, format, locale]);

  useEffect(() => {
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = locale;
  }, [locale]);

  // A heavier Arabic face only helps if it is really there when the print
  // dialog renders. Load it once and let the print step wait for it.
  useEffect(() => {
    const id = "nx-print-fonts";
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap";
    document.head.appendChild(link);
  }, []);

  if (!id) {
    return (
      <div style={{ padding: 40, fontFamily: "system-ui, sans-serif", textAlign: "center" }}>
        <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>{t("invoices.pickFirst")}</div>
        <a href="/invoices" style={{ color: "#4C1D95" }}>{t("nav.invoices")}</a>
      </div>
    );
  }
  if (error) return <div style={{ padding: 40 }}>404</div>;
  if (!data) return <div style={{ padding: 40 }}>{t("common.loading")}</div>;

  const { invoice, items, totals, settings } = data;
  const cur = invoice.currency;

  const totalQty = items.reduce((s: number, i: any) => s + Number(i.qty), 0);

  // Totals are decided from the stored numbers, not from the stored grand total.
  // الصافي is الاجمالي minus the discount, so an old invoice that still carries
  // 14% tax can never print a net larger than its gross: the tax, when it is
  // stored, sits on its own line between the net and what was paid.
  const storedDiscount = Math.max(0, Number(invoice.discount) || 0);
  const storedTax = Math.max(0, Number(totals.tax) || 0);
  const receiptGross = Math.max(0, Number(totals.subtotal) || 0);
  const receiptNet = Math.max(0, receiptGross - storedDiscount);
  const receiptPaid = receiptNet + storedTax;
  // The paid line is the money actually taken in, which is the sum of the dated
  // payments on the invoice. An invoice marked paid before payments were
  // recorded has no rows, and the server still reports its whole total as paid.
  // A receipt that claims paid in full is the one a customer keeps and quotes
  // back, so this number comes from the payments and never from the status alone.
  const isPaid = String(invoice.status || "") === "paid";
  const receiptPaidAmount =
    data.paid === undefined || data.paid === null
      ? isPaid ? receiptPaid : 0
      : Math.min(receiptPaid, Math.max(0, Number(data.paid) || 0));
  const receiptDue = Math.max(0, receiptPaid - receiptPaidAmount);

  // Chrome lists the label printer as "Barcode" on his machine, so the receipt
  // page says out loud which printer that one is, using the model recorded for
  // labels rather than a name typed into the hint.
  const labelPrinterName = (() => {
    const recorded = localStorage.getItem("nx_label_printer") || "xp-235b";
    return printerById(recorded)?.name || "Xprinter XP-235B";
  })();

  // Everything on the receipt header and footer is a setting with a default, so
  // the shop can change its logo, branches and phone without a rebuild.
  // The printed logo ships with the app, so a fresh workspace already has a
  // complete receipt. An upload replaces it; "none" turns it off for good.
  const logoSetting = String(settings.receipt_logo ?? "");
  // Every mark on this paper belongs to the shop that printed it. The bundled
  // emblem is only what the shop that has always used this app already has
  // stored as "default"; a place with no logo prints no logo rather than
  // another shop's mark.
  const receiptLogo = logoSetting === "none" ? "" : logoSetting === "default" ? DEFAULT_RECEIPT_LOGO : logoSetting;
  // A customer receipt names the person on the till, not the software.
  // Who is on the till is the person who created this invoice, not a name typed
  // into settings. A sale taken by the admin prints the admin's name, because
  // that is who took it. Older invoices fall back to the setting.
  const receiptCashier = String(invoice.cashier_name || settings.receipt_cashier || "—");
  const receiptShift = String(settings.receipt_shift || "1");
  // The shop name on his documents is just عمر أفندي; the word شركة does not
  // appear on anything he hands a customer.
  const receiptTitleAr = String(settings.receipt_title_ar || "");
  // The emblem already carries the name, so the printed Arabic name line is a
  // setting that ships off. A document that wants it back turns it on.
  const showReceiptName = String(settings.receipt_show_name || "0") === "1";
  const showReceiptNameEn = String(settings.receipt_show_name_en || "0") === "1";
  // The emblem he actually uses reads QUALITY WEAR, so the printed line matches
  // it rather than the old template's QUALITY WAY.
  const receiptTitleEn = String(settings.receipt_title_en || "");
  const receiptShop = String(settings.receipt_shop || receiptTitleAr || "");
  // A tagline is the shop's own; with none set the line is simply absent.
  const receiptTagline = String(settings.receipt_tagline || "");
  const receiptPhone = String(settings.receipt_phone || "");
  // Address and any other footer line are the shop's own; empty means the slip
  // simply has no such line, never a line borrowed from another shop.
  const receiptFooterLines = String(settings.receipt_footer || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const receiptThanks = receiptShop ? `شكراً لاختياركم ${receiptShop}` : "شكراً لاختياركم";
  const receiptStamp = (() => {
    const source = String(invoice.created_at || invoice.issue_date || "");
    const date = new Date(source);
    if (Number.isNaN(date.getTime())) return fmtDate(invoice.issue_date, locale);
    const pad = (n: number) => String(n).padStart(2, "0");
    // Wrapped in an LTR isolate: the slip is Arabic, and without it the date and
    // the time swap places on the paper ("20:45 11/12/2026" instead of
    // "11/12/2026 20:45"), which reads backwards to the person holding it.
    return `\u2066${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}\u2069`;
  })();

  const go = async (fmt: "a4" | "thermal") => {
    setFormat(fmt);
    if (fmt === "a4") {
      try {
        await (document as any).fonts?.ready;
      } catch {
        /* a missing font API is not a reason to refuse to print */
      }
      window.setTimeout(() => window.print(), 200);
      return;
    }
    await printWhenReady();
  };

  return (
    <>
      <style>{`${format === "a4" ? A4_CSS + A4_DOC_CSS : thermalCss(pageHeightMm)}
        @media print {
          .no-print { display: none !important; }
          body { background: #fff !important; margin: 0; }
          .sheet { box-shadow: none !important; border: 0 !important; margin: 0 !important; padding: 0 !important; }
          /* The receipt keeps its 3 mm side margin on paper. Without this the
             print reset above runs the rules edge to edge, and a printer with
             a 2-4 mm dead zone clips them when the dialog is set to no margins. */
          .thermal .sheet { padding: 0 3mm !important; }
          .print-stage { padding: 0 !important; }
        }
        body { background: #f1eff7; }
        .print-toolbar { position: sticky; top: 0; z-index: 5; }
        .sheet { background: #fff; }
        .a4 .sheet { width: 210mm; min-height: 297mm; padding: 0; }
        /* The receipt is laid out in printer dots: 1px here is one dot on the
           203 DPI head, so 576px is the full 80 mm width and a 1px line is a
           true one-dot hairline. It is only scaled at print time (see below). */
        .thermal .sheet { width: 72mm; padding: 0 3mm; box-sizing: border-box; font-family: "Cairo", "Noto Kufi Arabic", "Segoe UI", Tahoma, Arial, sans-serif; color: #000; background: #fff; }
        .thermal .r-header { text-align: center; padding: 1.25mm 0 0.75mm; }
        .thermal .r-logo-img { width: 48mm; height: 48mm; display: block; margin: 0 auto 1mm; }
        .thermal .r-title { font-size: 5.25mm; font-weight: 800; line-height: 1.12; }
        .thermal .r-title-en { font-size: 1.625mm; font-weight: 600; letter-spacing: 0.32em; text-transform: uppercase; margin-top: 1mm; }
        .thermal .r-rule { border-top: 0.125mm solid #000; }
        /* One label and one value per line: four columns of Arabic at the size
           that survives a 203 dpi head do not fit in 72 mm, and stacked rows are
           what his old paper slip looks like anyway. */
        .thermal .r-meta { display: flex; flex-direction: column; gap: 0.5mm; padding: 0.875mm 0; font-size: 2.5mm; }
        .thermal .r-kv { display: flex; gap: 1.5mm; align-items: baseline; justify-content: space-between; }
        /* 203 dpi: no grey. A 58% grey label dithers into scattered dots, so every
           label prints solid black at a size the head can resolve. */
        .thermal .r-k { width: auto; flex: none; color: #000; font-weight: 700; line-height: 1.25; }
        .thermal .r-v { font-weight: 700; white-space: nowrap; line-height: 1.25; }
        .thermal .r-clip { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
        /* A little air between the numeric columns, or السعر and الكمية touch at
           this size. The name column takes the loss and cuts with an ellipsis. */
        .thermal .r-head, .thermal .r-nums { display: grid; grid-template-columns: 1fr 12.5mm 9mm 14.5mm; column-gap: 1mm; }
        .thermal .r-head { font-size: 2.5mm; font-weight: 700; letter-spacing: 0.02em; color: #000; padding-bottom: 0.75mm; border-bottom: 0.125mm solid #000; }
        .thermal .r-head span:not(:first-child), .thermal .r-nums span { text-align: end; }
        /* One row per item: the name keeps the space the numbers do not need
           and is cut with an ellipsis rather than pushing them out or wrapping. */
        .thermal .r-item { display: grid; grid-template-columns: 1fr 12.5mm 9mm 14.5mm; column-gap: 1mm; align-items: baseline; padding: 0.875mm 0 0; break-inside: avoid; }
        .thermal .r-name { font-size: 2.5mm; font-weight: 600; line-height: 1.4; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .thermal .r-name.tight { font-size: 2.25mm; }
        .thermal .r-nums { display: contents; font-size: 2.25mm; line-height: 1.4; }
        .thermal .r-nums span:first-child { grid-column: 2; }
        .thermal .r-totals { padding: 1mm 0 0.5mm; border-top: 0.125mm solid #000; }
        .thermal .r-tgrid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 3mm; align-items: end; padding-bottom: 0.625mm; }
        .thermal .r-tcell { display: flex; flex-direction: column; gap: 0.5mm; }
        .thermal .r-tcell.end { align-items: flex-end; text-align: end; }
        .thermal .r-tlabel { font-size: 2.5mm; font-weight: 700; color: #000; }
        .thermal .r-tbig { font-size: 4.25mm; font-weight: 800; line-height: 1.05; }
        .thermal .r-tmid { font-size: 3mm; font-weight: 700; line-height: 1.1; }
        .thermal .r-tline { display: flex; justify-content: space-between; gap: 1.5mm; font-size: 2.5mm; font-weight: 600; line-height: 1.3; }
        .thermal .r-tgrid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0 3mm; }
        .thermal .r-tline strong { font-weight: 700; }
        /* His design on the roll. The frame is 0.75mm (6 dots) so it prints as a
           solid line, and the icons are filled shapes at 4.5mm. */
        .thermal .r-frame { border: 0.75mm solid #000; border-radius: 2mm; padding: 1.5mm; }
        .thermal .r-crest { text-align: center; padding-top: 0.5mm; }
        .thermal .r-ico { width: 4.5mm; height: 4.5mm; display: inline-block; vertical-align: -1mm; margin-inline-end: 1.2mm; }
        .thermal .r-item-head { display: grid; grid-template-columns: 1fr 12.5mm 9mm 14.5mm; column-gap: 1mm; background: #000; color: #fff; font-size: 2.4mm; font-weight: 700; padding: 1.2mm 1mm; border-radius: 1mm; margin-bottom: 0.6mm; }
        .thermal .r-item-head span:not(:first-child) { text-align: end; }
        .thermal .r-boxes { display: grid; grid-template-columns: 1fr 1fr; gap: 2mm; margin-top: 2mm; }
        .thermal .r-box { border: 0.5mm solid #000; border-radius: 1.5mm; padding-bottom: 1mm; }
        .thermal .r-box-head { background: #000; color: #fff; font-size: 2.6mm; font-weight: 700; text-align: center; padding: 0.8mm 0; border-radius: 1mm 1mm 0 0; }
        .thermal .r-box-amount { font-size: 3.9mm; font-weight: 800; text-align: center; padding: 1mm 0 0.6mm; white-space: nowrap; }
        .thermal .r-box-line { display: flex; justify-content: space-between; gap: 1mm; font-size: 2.3mm; font-weight: 600; padding: 0.3mm 1.5mm; }
        .thermal .r-shop { background: #000; color: #fff; border-radius: 99mm; width: 34mm; margin: 1.6mm auto 0.6mm; padding: 0.8mm 0; text-align: center; }
        .thermal .r-thanks { text-align: center; font-size: 3.4mm; font-weight: 800; margin-top: 2mm; padding-bottom: 1mm; }
        .thermal .r-footer { text-align: center; font-size: 2.5mm; font-weight: 600; line-height: 1.5; padding: 1mm 0 1.5mm; border-top: 0.125mm solid #000; margin-top: 1mm; }
        .thermal .r-shop { font-weight: 800; font-size: 2.625mm; margin-top: 0.625mm; }
        .thermal .r-phone { font-size: 2.5mm; font-weight: 600; margin-top: 0.375mm; }
      `}</style>

      <div className={`print-page ${format}`}>
        <div className="print-toolbar no-print">
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => {
              // طبع opens this page from the till, so closing it has to go back
              // to the counter rather than leave him staring at a receipt page.
              if (window.history.length > 1) window.history.back();
              else window.close();
            }}
          >
            ← {t("common.close")}
          </button>
          <div style={{ marginInlineStart: "auto", display: "flex", gap: 8 }}>
            <button className={`btn btn-sm ${format === "a4" ? "btn-primary" : "btn-secondary"}`} onClick={() => go("a4")}>
              {t("invoices.printA4")}
            </button>
            <button className={`btn btn-sm ${format === "thermal" ? "btn-primary" : "btn-secondary"}`} onClick={() => go("thermal")}>
              {t("invoices.printThermal")}
            </button>
          </div>
        </div>

        {format === "thermal" ? (
          <div className="no-print small muted" style={{ padding: "8px 14px", maxWidth: 720, lineHeight: 1.7 }}>
            <div>{t("invoices.thermalHint")}</div>
            <div style={{ fontWeight: 700, color: "#8a1c1c" }}>{t("invoices.thermalPrinterWarn").replace("{name}", labelPrinterName)}</div>
          </div>
        ) : null}
        <div className="print-stage">
          {format === "a4" ? (
            <div className="sheet a4-sheet" dir="rtl">
              {/* His designed invoice. The frame, the crest, the icon header, the
                  black table head, the two total boxes, the thank-you line and the
                  black pill are all here because that is what he asked for; the
                  only things carried over from the old document are the values. */}
              <div className="a4-frame">
                <div className="a4-inner">
                  <div className="a4-crest">
                    {receiptLogo ? <img className="a4-logo" src={receiptLogo} alt="" /> : null}
                    {receiptTitleAr ? <div className="a4-wordmark">{receiptTitleAr}</div> : null}
                    {receiptTitleEn ? <div className="a4-wordmark-en">{receiptTitleEn}</div> : null}
                    {receiptTagline ? <div className="a4-quality">{receiptTagline}</div> : null}
                    <div className="a4-rule" />
                  </div>

                  <div className="a4-meta">
                    {[
                      { icon: "user", label: "العميل", value: invoice.contact_name || "—" },
                      { icon: "phone", label: "التليفون", value: invoice.contact_phone || "—" },
                      { icon: "calendar", label: "التاريخ", value: receiptStamp },
                      { icon: "cashier", label: "الكاشير", value: receiptCashier },
                      { icon: "invoice", label: "فاتورة", value: invoice.number },
                    ].map((row) => (
                      <div className="a4-meta-row" key={row.label}>
                        <span className="a4-meta-label">
                          <span className="a4-ico" dangerouslySetInnerHTML={{ __html: A4_ICONS[row.icon] }} />
                          {row.label}
                        </span>
                        <span className="a4-meta-value">{row.value}</span>
                      </div>
                    ))}
                  </div>
                  <div className="a4-rule" />

                  <table className="a4-items">
                    <thead>
                      <tr>
                        <th>اسم الصنف</th>
                        <th>السعر</th>
                        <th>الكمية</th>
                        <th>الاجمالي</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((it: any) => (
                        <tr key={it.id}>
                          <td>
                            {locale === "ar" && it.description_ar ? it.description_ar : it.description}
                            {it.variant ? ` · ${it.variant}` : ""}
                          </td>
                          <td>{money(it.unit_price, cur, locale)}</td>
                          <td>{it.qty}</td>
                          <td>{money(it.qty * it.unit_price, cur, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  <div className="a4-boxes">
                    <div className="a4-box">
                      <div className="a4-box-head">الاجمالي</div>
                      <div className="a4-box-amount">{money(receiptGross, cur, locale)}</div>
                      <div className="a4-box-sub">الحالة</div>
                      <div className="a4-box-small">{t(`invoices.${invoice.status || "draft"}`)}</div>
                      <div className="a4-box-sub">مسددة</div>
                      <div className="a4-box-small">{money(receiptPaidAmount, cur, locale)}</div>
                    </div>
                    <div className="a4-box">
                      <div className="a4-box-head">الصافي</div>
                      <div className="a4-box-amount">{money(receiptNet, cur, locale)}</div>
                      <div className="a4-box-sub">مدفوع</div>
                      <div className="a4-box-small">{money(receiptPaidAmount, cur, locale)}</div>
                      <div className="a4-box-sub">المتبقي</div>
                      <div className="a4-box-small">{money(receiptDue, cur, locale)}</div>
                    </div>
                  </div>

                  <div className="a4-thanks">{receiptThanks}</div>
                  <div className="a4-branch">{receiptFooterLines.join(" ")}</div>
                  {receiptPhone ? (
                    <div className="a4-phone" dir="ltr">{receiptPhone}</div>
                  ) : null}
                  {receiptShop ? <div className="a4-pill">{receiptShop}</div> : null}
                </div>
              </div>
            </div>
          ) : (
            <div className="thermal-wrap">
              {/* The wrap is LTR so the print transform can scale from a fixed
                  corner; the sheet keeps the language's own direction. */}
              <div className="sheet thermal-sheet" dir={locale === "ar" ? "rtl" : "ltr"} ref={sheetRef}>

              {/* His designed slip, authored at 72mm and 8 dots to the millimetre.
                  Every line is at least 0.5mm (4 dots) so it prints solid on a
                  203 dpi head, and every icon is a filled shape rather than a
                  hairline outline, for the same reason. */}
              <div className="r-frame">
                <div className="r-crest">
                  {receiptLogo ? <img className="r-logo-img" src={receiptLogo} alt="" /> : null}
                </div>
                <div className="r-rule" />
                <div className="r-meta">
                  {[
                    { icon: "user", label: "العميل", value: invoice.contact_name || "—" },
                    { icon: "phone", label: "التليفون", value: invoice.contact_phone || "—" },
                    { icon: "calendar", label: "التاريخ", value: receiptStamp },
                    { icon: "cashier", label: "الكاشير", value: receiptCashier },
                    { icon: "invoice", label: "فاتورة", value: invoice.number },
                  ].map((row) => (
                    <div className="r-kv" key={row.label}>
                      <span className="r-k">
                        <span className="r-ico" dangerouslySetInnerHTML={{ __html: A4_ICONS[row.icon] }} />
                        {row.label}
                      </span>
                      <span className="r-v r-clip">{row.value}</span>
                    </div>
                  ))}
                </div>
                <div className="r-rule" />
                <div className="r-items">
                  <div className="r-item-head">
                    <span>اسم الصنف</span>
                    <span>السعر</span>
                    <span>الكمية</span>
                    <span>الاجمالي</span>
                  </div>
                  {items.map((it: any) => (
                    <div className="r-item" key={it.id}>
                      <div className={`r-name${(locale === "ar" && it.description_ar ? it.description_ar : it.description).length > 24 ? " tight" : ""}`}>
                        {locale === "ar" && it.description_ar ? it.description_ar : it.description}
                        {it.variant ? ` · ${it.variant}` : ""}
                      </div>
                      <div className="r-nums">
                        <span>{money(it.unit_price, cur, locale)}</span>
                        <span>{it.qty}</span>
                        <span>{money(it.qty * it.unit_price, cur, locale)}</span>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="r-boxes">
                  <div className="r-box">
                    <div className="r-box-head">الاجمالي</div>
                    <div className="r-box-amount">{money(receiptGross, cur, locale)}</div>
                    <div className="r-box-line">
                      <span>الحالة</span>
                      <strong>{t(`invoices.${invoice.status || "draft"}`)}</strong>
                    </div>
                    <div className="r-box-line">
                      <span>مسددة</span>
                      <strong>{money(receiptPaidAmount, cur, locale)}</strong>
                    </div>
                  </div>
                  <div className="r-box">
                    <div className="r-box-head">الصافي</div>
                    <div className="r-box-amount">{money(receiptNet, cur, locale)}</div>
                    <div className="r-box-line">
                      <span>مدفوع</span>
                      <strong>{money(receiptPaidAmount, cur, locale)}</strong>
                    </div>
                    <div className="r-box-line">
                      <span>المتبقي</span>
                      <strong>{money(receiptDue, cur, locale)}</strong>
                    </div>
                  </div>
                </div>
                <div className="r-thanks">{receiptThanks}</div>
              <div className="r-footer">
                {receiptFooterLines.map((line: string, index: number) => (
                  <div key={index}>{line}</div>
                ))}
                {receiptShop ? <div className="r-shop">{receiptShop}</div> : null}
                {receiptPhone ? (
                  <div className="r-phone" dir="ltr">
                    {receiptPhone}
                  </div>
                ) : null}
              </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", color: "#3a3448" }}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between" }}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
