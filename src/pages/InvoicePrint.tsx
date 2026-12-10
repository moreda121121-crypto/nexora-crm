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

// One authored pixel is one printer dot, so the sheet is laid out 576 dots
// wide. 576 CSS px is 152 mm, which is not the width of the paper: the page box
// is declared in millimetres and the dot layout is scaled by exactly 72/152.4,
// so one authored dot lands on one dot of the 203 dpi head. Without a physical
// page box the browser lays out a 152 mm page and the driver shrinks it to fit
// the 80 mm roll, which is what printed the receipt at half size.
const PRINT_SCALE = 72 / (576 / 96 * 25.4);
// The receipt page is measured and the paper height is set to that measurement,
// and it is never "auto". With an auto height the browser uses whatever paper
// the driver has and paginates the 152 mm-wide dot layout on it, so the slip
// ends after the second item and the totals and footer never print. The height
// also has to be on the wrapper: that fixed, clipped box is what stops Chrome
// paginating the unscaled layout before the print transform shrinks it.
const thermalCss = (heightMm: number) => `
@page { size: 72mm ${heightMm}mm; margin: 0; }
@media print {
  .thermal .sheet { transform: scale(${PRINT_SCALE.toFixed(6)}); transform-origin: top left; }
  .thermal .thermal-wrap { width: 72mm; height: ${heightMm}mm; overflow: hidden; direction: ltr; }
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
      setPageHeightMm(Math.max(40, Math.ceil((px * PRINT_SCALE * 25.4) / 96)));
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
      setPageHeightMm(Math.max(40, Math.ceil((px * PRINT_SCALE * 25.4) / 96)));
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
          .thermal .sheet { padding: 0 24px !important; }
          .print-stage { padding: 0 !important; }
        }
        body { background: #f1eff7; }
        .print-toolbar { position: sticky; top: 0; z-index: 5; }
        .sheet { background: #fff; }
        .a4 .sheet { width: 210mm; min-height: 297mm; padding: 0; }
        /* The receipt is laid out in printer dots: 1px here is one dot on the
           203 DPI head, so 576px is the full 80 mm width and a 1px line is a
           true one-dot hairline. It is only scaled at print time (see below). */
        .thermal .sheet { width: 576px; padding: 0 24px; box-sizing: border-box; font-family: "Cairo", "Noto Kufi Arabic", "Segoe UI", Tahoma, Arial, sans-serif; color: #000; background: #fff; }
        .thermal .r-header { text-align: center; padding: 10px 0 6px; }
        .thermal .r-logo-img { width: 384px; height: 384px; display: block; margin: 0 auto 8px; }
        .thermal .r-title { font-size: 42px; font-weight: 800; line-height: 1.12; }
        .thermal .r-title-en { font-size: 13px; font-weight: 600; letter-spacing: 0.32em; text-transform: uppercase; margin-top: 8px; }
        .thermal .r-rule { border-top: 1px solid #000; }
        /* One label and one value per line: four columns of Arabic at the size
           that survives a 203 dpi head do not fit in 72 mm, and stacked rows are
           what his old paper slip looks like anyway. */
        .thermal .r-meta { display: flex; flex-direction: column; gap: 4px; padding: 7px 0; font-size: 20px; }
        .thermal .r-kv { display: flex; gap: 12px; align-items: baseline; justify-content: space-between; }
        /* 203 dpi: no grey. A 58% grey label dithers into scattered dots, so every
           label prints solid black at a size the head can resolve. */
        .thermal .r-k { width: auto; flex: none; color: #000; font-weight: 700; line-height: 1.25; }
        .thermal .r-v { font-weight: 700; white-space: nowrap; line-height: 1.25; }
        /* A little air between the numeric columns, or السعر and الكمية touch at
           this size. The name column takes the loss and cuts with an ellipsis. */
        .thermal .r-head, .thermal .r-nums { display: grid; grid-template-columns: 1fr 100px 72px 116px; column-gap: 8px; }
        .thermal .r-head { font-size: 20px; font-weight: 700; letter-spacing: 0.02em; color: #000; padding-bottom: 6px; border-bottom: 1px solid #000; }
        .thermal .r-head span:not(:first-child), .thermal .r-nums span { text-align: end; }
        /* One row per item: the name keeps the space the numbers do not need
           and is cut with an ellipsis rather than pushing them out or wrapping. */
        .thermal .r-item { display: grid; grid-template-columns: 1fr 100px 72px 116px; column-gap: 8px; align-items: baseline; padding: 7px 0 0; break-inside: avoid; }
        .thermal .r-name { font-size: 20px; font-weight: 600; line-height: 1.4; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .thermal .r-name.tight { font-size: 18px; }
        .thermal .r-nums { display: contents; font-size: 18px; line-height: 1.4; }
        .thermal .r-nums span:first-child { grid-column: 2; }
        .thermal .r-totals { padding: 8px 0 4px; border-top: 1px solid #000; }
        .thermal .r-tgrid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 24px; align-items: end; padding-bottom: 5px; }
        .thermal .r-tcell { display: flex; flex-direction: column; gap: 4px; }
        .thermal .r-tcell.end { align-items: flex-end; text-align: end; }
        .thermal .r-tlabel { font-size: 20px; font-weight: 700; color: #000; }
        .thermal .r-tbig { font-size: 34px; font-weight: 800; line-height: 1.05; }
        .thermal .r-tmid { font-size: 24px; font-weight: 700; line-height: 1.1; }
        .thermal .r-tline { display: flex; justify-content: space-between; gap: 12px; font-size: 20px; font-weight: 600; line-height: 1.3; }
        .thermal .r-tgrid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0 24px; }
        .thermal .r-tline strong { font-weight: 700; }
        .thermal .r-footer { text-align: center; font-size: 20px; font-weight: 600; line-height: 1.5; padding: 8px 0 12px; border-top: 1px solid #000; margin-top: 8px; }
        .thermal .r-shop { font-weight: 800; font-size: 21px; margin-top: 5px; }
        .thermal .r-phone { font-size: 20px; font-weight: 600; margin-top: 3px; }
      `}</style>

      <div className={`print-page ${format}`}>
        <div className="print-toolbar no-print">
          <button className="btn btn-secondary btn-sm" onClick={() => window.close()}>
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
                <div className="r-kv">
                  <span className="r-k">{t("receipt.date")}</span>
                  <span className="r-v" dir="ltr">{receiptStamp}</span>
                </div>
                <div className="r-kv">
                  <span className="r-k">{t("receipt.cashier")}</span>
                  <span className="r-v">{receiptCashier}</span>
                </div>
                <div className="r-kv">
                  <span className="r-k">{t("receipt.shift")}</span>
                  <span className="r-v">{receiptShift}</span>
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
