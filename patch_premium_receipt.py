import io, re, sys

path = 'src/pages/InvoicePrint.tsx'
s = io.open(path, encoding='utf-8').read()

# ── 1. the receipt is laid out in printer dots: 1 px = 1 dot at 203 DPI ─────
old_css_start = '''        .thermal .sheet { width: 80mm; padding: 0; font-family: "Segoe UI", Arial, sans-serif; font-size: 10.5px; color: #000; }'''
i = s.find(old_css_start)
if i < 0:
    sys.exit('thermal sheet css not found')
end_marker = '''        .thermal .r-phone { font-size: 10px; }'''
j = s.find(end_marker)
if j < 0:
    sys.exit('thermal css end not found')
new_css = '''        /* The receipt is laid out in printer dots: 1px here is one dot on the
           203 DPI head, so 576px is the full 80 mm width and a 1px line is a
           true one-dot hairline. It is only scaled at print time (see below). */
        .thermal .sheet { width: 576px; padding: 0 24px; box-sizing: border-box; font-family: "Cairo", "Noto Kufi Arabic", "Segoe UI", Tahoma, Arial, sans-serif; color: #000; background: #fff; }
        .thermal .r-header { text-align: center; padding: 22px 0 14px; }
        .thermal .r-logo-img { height: 88px; width: auto; max-width: 420px; object-fit: contain; display: block; margin: 0 auto 12px; }
        .thermal .r-title { font-size: 42px; font-weight: 800; line-height: 1.12; }
        .thermal .r-title-en { font-size: 13px; font-weight: 600; letter-spacing: 0.32em; text-transform: uppercase; margin-top: 8px; }
        .thermal .r-rule { border-top: 1px solid #000; }
        .thermal .r-meta { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 20px; padding: 14px 0; font-size: 17px; }
        .thermal .r-kv { display: flex; gap: 10px; align-items: baseline; }
        .thermal .r-k { width: 74px; flex: none; opacity: 0.58; }
        .thermal .r-v { font-weight: 600; }
        .thermal .r-head, .thermal .r-nums { display: grid; grid-template-columns: 1fr 96px 52px 116px; }
        .thermal .r-head { font-size: 14px; letter-spacing: 0.04em; opacity: 0.62; padding-bottom: 8px; border-bottom: 1px solid #000; }
        .thermal .r-head span:not(:first-child), .thermal .r-nums span { text-align: end; }
        .thermal .r-item { padding: 12px 0 10px; break-inside: avoid; }
        .thermal .r-name { font-size: 19px; font-weight: 600; line-height: 1.5; overflow-wrap: anywhere; }
        .thermal .r-nums { font-size: 17px; line-height: 1.6; }
        .thermal .r-nums span:first-child { grid-column: 2; }
        .thermal .r-totals { padding: 16px 0 6px; border-top: 1px solid #000; }
        .thermal .r-tgrid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 24px; align-items: end; padding-bottom: 12px; }
        .thermal .r-tcell { display: flex; flex-direction: column; gap: 4px; }
        .thermal .r-tcell.end { align-items: flex-end; text-align: end; }
        .thermal .r-tlabel { font-size: 15px; opacity: 0.62; }
        .thermal .r-tbig { font-size: 40px; font-weight: 800; line-height: 1.05; }
        .thermal .r-tmid { font-size: 24px; font-weight: 700; line-height: 1.1; }
        .thermal .r-tline { display: flex; justify-content: space-between; gap: 12px; font-size: 17px; line-height: 2; }
        .thermal .r-tline strong { font-weight: 700; }
        .thermal .r-footer { text-align: center; font-size: 15px; line-height: 1.75; padding: 16px 0 26px; border-top: 1px solid #000; margin-top: 14px; }
        .thermal .r-shop { font-weight: 800; font-size: 21px; margin-top: 10px; }
        .thermal .r-phone { font-size: 17px; font-weight: 600; margin-top: 4px; }'''
s = s[:i] + new_css + s[j + len(end_marker):]

# ── 2. print at true width: 576 dots -> 72 mm printable ────────────────────
old = '''const thermalCss = (heightMm: number) => `
@page { size: 80mm ${heightMm ? `${heightMm}mm` : "auto"}; margin: 4mm 4mm; }
`;'''
new = '''// One authored pixel is one printer dot, so the sheet is 576 dots wide and the
// print step scales it to the 72 mm the head can actually mark.
const DOT_SCALE = 72 / (576 / 96 * 25.4);
const thermalCss = (heightMm: number) => `
@page { size: 80mm ${heightMm ? `${heightMm}mm` : "auto"}; margin: 4mm 4mm; }
@media print { .thermal .sheet { zoom: ${DOT_SCALE}; } }
`;'''
if s.count(old) != 1:
    sys.exit('thermalCss anchor')
s = s.replace(old, new, 1)

# ── 3. page height measured in dots, converted with the same scale ─────────
old = '''      setPageHeightMm(Math.max(40, Math.ceil((px * 25.4) / 96) + 8));'''
if s.count(old) != 1:
    sys.exit('page height anchor')
s = s.replace(old, '''      setPageHeightMm(Math.max(40, Math.ceil((px * DOT_SCALE * 25.4) / 96) + 8));''', 1)

# ── 4. the Arabic face has to be there before the print dialog opens ───────
old = '''  useEffect(() => {
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = locale;
  }, [locale]);'''
if s.count(old) != 1:
    sys.exit('dir effect anchor')
s = s.replace(old, '''  useEffect(() => {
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
    link.href = "https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;800&display=swap";
    document.head.appendChild(link);
  }, []);''', 1)

old = '''  const go = (fmt: "a4" | "thermal") => {
    setFormat(fmt);
    window.setTimeout(() => window.print(), 200);
  };'''
if s.count(old) != 1:
    sys.exit('go anchor')
s = s.replace(old, '''  const go = async (fmt: "a4" | "thermal") => {
    setFormat(fmt);
    try {
      await (document as any).fonts?.ready;
    } catch {
      /* a missing font API is not a reason to refuse to print */
    }
    window.setTimeout(() => window.print(), 200);
  };''', 1)

# ── 5. the receipt itself: same fields, same order, typographic contrast ───
start = s.find('            <div className="sheet thermal-sheet" ref={sheetRef}>')
if start < 0:
    sys.exit('thermal markup start')
tail = '\n            </div>\n          )}'
stop = s.find(tail, start)
if stop < 0:
    sys.exit('thermal markup end')
new_markup = '''            <div className="sheet thermal-sheet" ref={sheetRef}>
              <div className="r-header">
                {receiptLogo ? <img className="r-logo-img" src={receiptLogo} alt="" /> : null}
                <div className="r-title">{receiptTitleAr}</div>
                {receiptTitleEn ? <div className="r-title-en">{receiptTitleEn}</div> : null}
              </div>
              <div className="r-rule" />
              <div className="r-meta">
                <div className="r-kv">
                  <span className="r-k">{t("receipt.date")}</span>
                  <span className="r-v">{receiptStamp}</span>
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
                    <div className="r-name">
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
                    <strong className="r-tbig">{money(totals.total, cur, locale)}</strong>
                  </div>
                  <div className="r-tcell end">
                    <span className="r-tlabel">{t("receipt.gross")}</span>
                    <strong className="r-tmid">{money(totals.subtotal, cur, locale)}</strong>
                  </div>
                </div>
                {Number(totals.tax) > 0 ? (
                  <div className="r-tline">
                    <span>{t("common.tax")} ({invoice.tax_rate}%)</span>
                    <strong>{money(totals.tax, cur, locale)}</strong>
                  </div>
                ) : null}
                <div className="r-tline">
                  <span>{t("receipt.paid")}</span>
                  <strong>{money(totals.total, cur, locale)}</strong>
                </div>
                <div className="r-tline">
                  <span>{t("receipt.due")}</span>
                  <strong>{money(0, cur, locale)}</strong>
                </div>
                <div className="r-tline">
                  <span>{t("receipt.discount")}</span>
                  <strong>{money(Number(invoice.discount) || 0, cur, locale)}</strong>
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
          )}'''
s = s[:start] + new_markup + s[stop + len(tail):]
io.open(path, 'w', encoding='utf-8').write(s)
print('InvoicePrint thermal pass done')
