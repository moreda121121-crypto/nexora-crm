import React, { useEffect, useRef, useState } from "react";
import { api, fmtDate, money } from "../api";
import type { Locale } from "../i18n";
import { translate } from "../i18n";
import { printerById } from "../printers";

// 750x750 black-on-white emblem, prepared for a 203 DPI head. Printed 384 dots
// wide, two thirds of the 576-dot printable width.
const DEFAULT_RECEIPT_LOGO = "/receipt-logo.png";

const A4_CSS = `
@page { size: A4; margin: 14mm 14mm 16mm; }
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
  // What is recorded against the invoice is its status: the app keeps no
  // separate payment rows, so an invoice that is not marked paid has nothing
  // against it. A receipt that claims paid in full is the one a customer keeps
  // and quotes back, so the paid line follows the status and the rest is due.
  const isPaid = String(invoice.status || "") === "paid";
  const receiptPaidAmount = isPaid ? receiptPaid : 0;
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
  const receiptLogo = logoSetting === "none" ? "" : logoSetting || DEFAULT_RECEIPT_LOGO;
  // A customer receipt names the person on the till, not the software.
  const receiptCashier = String(settings.receipt_cashier || "Admin");
  const receiptShift = String(settings.receipt_shift || "1");
  // The shop name on his documents is just عمر أفندي; the word شركة does not
  // appear on anything he hands a customer.
  const receiptTitleAr = String(settings.receipt_title_ar || "عمر أفندي");
  // The emblem already carries the name, so the printed Arabic name line is a
  // setting that ships off. A document that wants it back turns it on.
  const showReceiptName = String(settings.receipt_show_name || "0") === "1";
  const showReceiptNameEn = String(settings.receipt_show_name_en || "0") === "1";
  // The emblem he actually uses reads QUALITY WEAR, so the printed line matches
  // it rather than the old template's QUALITY WAY.
  const receiptTitleEn = String(settings.receipt_title_en ?? "OMAR EFFENDI QUALITY WEAR");
  const receiptShop = String(settings.receipt_shop || receiptTitleAr);
  const receiptPhone = String(settings.receipt_phone || "");
  const receiptFooterLines = String(
    settings.receipt_footer ||
      "دروج الاول: شارع مؤسسة الزكاة امام كوبري ابروج\nDokkan Adam 01119072247"
  )
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const receiptStamp = (() => {
    const source = String(invoice.created_at || invoice.issue_date || "");
    const date = new Date(source);
    if (Number.isNaN(date.getTime())) return fmtDate(invoice.issue_date, locale);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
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
      <style>{`${format === "a4" ? A4_CSS : thermalCss(pageHeightMm)}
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
            <div className="sheet a4-sheet">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", paddingBottom: 18, borderBottom: "2px solid #151220" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <svg width="34" height="34" viewBox="0 0 64 64">
                      <defs>
                        <linearGradient id="pg" x1="0" y1="0" x2="1" y2="1">
                          <stop offset="0" stopColor="#9B6BFF" />
                          <stop offset="1" stopColor="#4C1D95" />
                        </linearGradient>
                      </defs>
                      <rect width="64" height="64" rx="16" fill="url(#pg)" />
                      <path d="M20 45V19h5.6l13 16.4V19H44v26h-5.6L25.4 28.6V45z" fill="#fff" />
                    </svg>
                    <div>
                      <div style={{ fontSize: 15, letterSpacing: "0.22em", fontWeight: 700 }}>NEXORA</div>
                      <div style={{ fontSize: 9.5, color: "#6f6880", letterSpacing: "0.04em" }}>NEXORA · شريكك التقني</div>
                    </div>
                  </div>
                  <div style={{ marginTop: 12, fontSize: 10, color: "#6f6880", lineHeight: 1.7 }}>
                    {settings.receipt_title_ar || settings.workspace_name}
                    <br />
                    Cairo, Egypt
                    <br />
                    <span dir="ltr">{settings.storefront_whatsapp}</span>
                  </div>
                </div>
                <div style={{ textAlign: "end" }}>
                  <div style={{ fontSize: 9, letterSpacing: "0.14em", textTransform: "uppercase", color: "#918ba1" }}>
                    {t("invoices.number")}
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 700, marginTop: 2 }}>{invoice.number}</div>
                  <div style={{ fontSize: 10, color: "#6f6880", marginTop: 8, lineHeight: 1.7 }}>
                    {t("invoices.issueDate")}: {fmtDate(invoice.issue_date, locale)}
                    <br />
                    {t("invoices.dueDate")}: {fmtDate(invoice.due_date, locale)}
                    <br />
                    {t("invoices.status")}: {t(`invoices.${invoice.status}`)}
                  </div>
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24, margin: "22px 0" }}>
                <div>
                  <div style={{ fontSize: 8.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "#918ba1", marginBottom: 6 }}>
                    {t("invoices.billTo")}
                  </div>
                  <div style={{ fontSize: 11.5, lineHeight: 1.75 }}>
                    <strong>{invoice.contact_name}</strong>
                    <br />
                    {invoice.company_name || ""}
                    {invoice.company_name ? <br /> : null}
                    {invoice.contact_email}
                    <br />
                    <span dir="ltr">{invoice.contact_phone}</span>
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 8.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "#918ba1", marginBottom: 6 }}>
                    {t("invoices.invoiceFor")}
                  </div>
                  <div style={{ fontSize: 11.5, lineHeight: 1.75 }}>{invoice.deal_title || settings.workspace_name}</div>
                </div>
              </div>

              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                <thead>
                  <tr>
                    {[t("invoices.description"), t("invoices.qty"), t("invoices.price"), t("common.amount")].map((h, i) => (
                      <th
                        key={h}
                        style={{
                          textAlign: i === 0 ? "start" : "end",
                          fontSize: 8.5,
                          letterSpacing: "0.1em",
                          textTransform: "uppercase",
                          color: "#918ba1",
                          padding: "8px 0",
                          borderBottom: "1px solid #ded8ea",
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((it: any) => (
                    <tr key={it.id}>
                      <td style={{ padding: "10px 0", borderBottom: "1px solid #ece9f2" }}>
                        {locale === "ar" && it.description_ar ? it.description_ar : it.description}
                        {it.variant ? <span style={{ color: "#6b6480" }}> · {it.variant}</span> : null}
                      </td>
                      <td style={{ textAlign: "end", borderBottom: "1px solid #ece9f2" }}>{it.qty}</td>
                      <td style={{ textAlign: "end", borderBottom: "1px solid #ece9f2" }}>{money(it.unit_price, cur, locale)}</td>
                      <td style={{ textAlign: "end", borderBottom: "1px solid #ece9f2", fontWeight: 600 }}>
                        {money(it.qty * it.unit_price, cur, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
                <div style={{ width: 260, fontSize: 11, display: "flex", flexDirection: "column", gap: 6 }}>
                  <Row label={t("common.subtotal")} value={money(receiptGross, cur, locale)} />
                  {storedDiscount > 0 ? (
                    <Row label={t("common.discount")} value={`-${money(storedDiscount, cur, locale)}`} />
                  ) : null}
                  {storedTax > 0 ? (
                    <Row label={`${t("common.tax")} (${invoice.tax_rate}%)`} value={money(storedTax, cur, locale)} />
                  ) : null}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      borderTop: "1.5px solid #151220",
                      paddingTop: 8,
                      marginTop: 2,
                      fontSize: 14,
                      fontWeight: 700,
                    }}
                  >
                    <span>{t("common.total")}</span>
                    <span>{money(receiptPaid, cur, locale)}</span>
                  </div>
                </div>
              </div>

              {invoice.notes ? (
                <div style={{ marginTop: 26, borderTop: "1px solid #ece9f2", paddingTop: 12 }}>
                  <div style={{ fontSize: 8.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "#918ba1", marginBottom: 5 }}>
                    {t("invoices.notes")}
                  </div>
                  <div style={{ fontSize: 10.5, color: "#3a3448", lineHeight: 1.7 }}>{invoice.notes}</div>
                </div>
              ) : null}

              <div style={{ marginTop: 30, fontSize: 9.5, color: "#918ba1", textAlign: "center" }}>{t("invoices.thanks")}</div>
            </div>
          ) : (
            <div className="thermal-wrap">
              {/* The wrap is LTR so the print transform can scale from a fixed
                  corner; the sheet keeps the language's own direction. */}
              <div className="sheet thermal-sheet" dir={locale === "ar" ? "rtl" : "ltr"} ref={sheetRef}>
              <div className="r-header">
                {receiptLogo ? <img className="r-logo-img" src={receiptLogo} alt="" /> : null}
                {showReceiptName ? <div className="r-title">{receiptTitleAr}</div> : null}
                {showReceiptNameEn && receiptTitleEn ? <div className="r-title-en">{receiptTitleEn}</div> : null}
              </div>
              <div className="r-rule" />
              <div className="r-meta">
                {/* Who the invoice is for comes first, above the date and the
                    cashier: his customer is the person reading the slip. Both
                    values are the ones stored on the contact he picked on the
                    invoice, never something typed at the till, and both rows
                    disappear when no customer was selected. */}
                {invoice.contact_name ? (
                  <div className="r-kv">
                    <span className="r-k">{t("receipt.customer")}</span>
                    <span className="r-v r-clip">{invoice.contact_name}</span>
                  </div>
                ) : null}
                {invoice.contact_phone ? (
                  <div className="r-kv">
                    <span className="r-k">{t("receipt.phone")}</span>
                    <span className="r-v" dir="ltr">{invoice.contact_phone}</span>
                  </div>
                ) : null}
                <div className="r-kv">
                  <span className="r-k">{t("receipt.date")}</span>
                  <span className="r-v" dir="ltr">{receiptStamp}</span>
                </div>
                <div className="r-kv">
                  <span className="r-k">{t("receipt.cashier")}</span>
                  <span className="r-v">{receiptCashier}</span>
                </div>
                <div className="r-kv">
                  <span className="r-k">{t("receipt.bon")}</span>
                  <span className="r-v">{invoice.number}</span>
                </div>
              </div>
              <div className="r-rule" />
              <div className="r-head">
                <span>{t("receipt.item")}</span>
                <span>{t("receipt.price")}</span>
                <span>{t("receipt.qty")}</span>
                <span>{t("receipt.line")}</span>
              </div>
              <div className="r-items">
                {items.map((it: any) => (
                  <div key={it.id} className="r-item">
                    <div className={`r-name${(locale === "ar" && it.description_ar ? it.description_ar : it.description).length > 26 ? " tight" : ""}`}>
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
              <div className="r-totals">
                <div className="r-tgrid">
                  <div className="r-tcell">
                    <span className="r-tlabel">{t("receipt.net")}</span>
                    <strong className="r-tbig">{money(receiptNet, cur, locale)}</strong>
                  </div>
                  <div className="r-tcell end">
                    <span className="r-tlabel">{t("receipt.gross")}</span>
                    <strong className="r-tmid">{money(receiptGross, cur, locale)}</strong>
                  </div>
                </div>
                {storedTax > 0 ? (
                  <div className="r-tline">
                    <span>{t("common.tax")} ({invoice.tax_rate}%)</span>
                    <strong>{money(storedTax, cur, locale)}</strong>
                  </div>
                ) : null}
                {storedDiscount > 0 ? (
                  <div className="r-tline">
                    <span>{t("receipt.discount")}</span>
                    <strong>-{money(storedDiscount, cur, locale)}</strong>
                  </div>
                ) : null}
                {!isPaid ? (
                  <div className="r-tline">
                    <span>{t("invoices.status")}</span>
                    <strong>{t(`invoices.${invoice.status || "draft"}`)}</strong>
                  </div>
                ) : null}
                <div className="r-tline">
                  <span>{t("receipt.paid")}</span>
                  <strong>{money(receiptPaidAmount, cur, locale)}</strong>
                </div>
                <div className="r-tgrid2">
                  <div className="r-tline">
                    <span>{t("receipt.due")}</span>
                    <strong>{money(receiptDue, cur, locale)}</strong>
                  </div>
                </div>
              </div>
              <div className="r-footer">
                {receiptFooterLines.map((line: string, index: number) => (
                  <div key={index}>{line}</div>
                ))}
                <div className="r-shop">{receiptShop}</div>
                {receiptPhone ? (
                  <div className="r-phone" dir="ltr">
                    {receiptPhone}
                  </div>
                ) : null}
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
