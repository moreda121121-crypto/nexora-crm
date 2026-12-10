import io, re, sys

p = 'src/pages/InvoicePrint.tsx'
s = open(p, encoding='utf-8').read()

start = s.index('<div className="sheet thermal-sheet"')
end_anchor = '            </div>\n          )}'
end = s.index(end_anchor, start)

new_block = '''<div className="sheet thermal-sheet" ref={sheetRef}>
              {receiptLogo ? (
                <div className="r-logo">
                  <img src={receiptLogo} alt="" />
                </div>
              ) : null}
              <div className="r-rule" />
              <div className="r-meta">
                <div>{t("receipt.date")}: {receiptStamp}</div>
                <div>{t("receipt.cashier")}: {receiptCashier}</div>
                <div className="r-split">
                  <span>{t("receipt.shift")}: {receiptShift}</span>
                  <span>{t("receipt.bon")}: {invoice.number}</span>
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
              <div className="r-rule" />
              <div className="r-totals">
                <div className="r-tline">
                  <span>{t("receipt.net")}: <strong>{money(totals.subtotal, cur, locale)}</strong></span>
                  <span>{t("receipt.gross")}: <strong>{money(totals.total, cur, locale)}</strong></span>
                </div>
                <div className="r-tline">
                  <span>{t("receipt.paid")}: <strong>{money(totals.total, cur, locale)}</strong></span>
                </div>
                <div className="r-tline">
                  <span>{t("receipt.due")}: <strong>{money(0, cur, locale)}</strong></span>
                  <span>{t("receipt.discount")}: <strong>{money(Number(invoice.discount) || 0, cur, locale)}</strong></span>
                </div>
              </div>
              <div className="r-rule" />
              <div className="r-footer">
                {receiptFooterLines.map((line: string, index: number) => (
                  <div key={index}>{line}</div>
                ))}
                <div className="r-shop">{receiptShop}</div>
                {receiptPhone ? <div className="r-phone" dir="ltr">{receiptPhone}</div> : null}
              </div>
'''
s = s[:start] + new_block + s[end:]

anchor_totalqty = '  const totalQty = items.reduce((s: number, i: any) => s + Number(i.qty), 0);'
assert s.count(anchor_totalqty) == 1
derived = anchor_totalqty + '''

  // Everything on the receipt header and footer is a setting with a default, so
  // the shop can change its logo, branches and phone without a rebuild.
  const receiptLogo = String(settings.receipt_logo || "");
  const receiptCashier = String(settings.receipt_cashier || settings.workspace_name || "");
  const receiptShift = String(settings.receipt_shift || "1");
  const receiptShop = String(settings.receipt_shop || settings.workspace_name || "NEXORA");
  const receiptPhone = String(settings.receipt_phone || settings.storefront_whatsapp || "");
  const receiptFooterLines = String(settings.receipt_footer || "")
    .split("\\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const receiptStamp = (() => {
    const source = String(invoice.created_at || invoice.issue_date || "");
    const date = new Date(source);
    if (Number.isNaN(date.getTime())) return fmtDate(invoice.issue_date, locale);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  })();'''
s = s.replace(anchor_totalqty, derived, 1)

old_css = '        .thermal .sheet { width: 80mm; padding: 0; font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 10.5px; }'
assert s.count(old_css) == 1
new_css = '''        .thermal .sheet { width: 80mm; padding: 0; font-family: "Segoe UI", Arial, sans-serif; font-size: 10.5px; color: #000; }
        .thermal .r-logo { text-align: center; padding: 2px 0 6px; }
        .thermal .r-logo img { max-width: 46mm; max-height: 18mm; object-fit: contain; }
        .thermal .r-rule { border-top: 1px dashed #000; margin: 4px 0; }
        .thermal .r-meta { font-size: 10px; line-height: 1.6; }
        .thermal .r-split { display: flex; justify-content: space-between; gap: 6px; }
        .thermal .r-head, .thermal .r-nums { display: grid; grid-template-columns: 1fr 17mm 10mm 20mm; gap: 1mm; font-size: 9.5px; }
        .thermal .r-head { font-weight: 700; border-bottom: 1px solid #000; padding-bottom: 2px; }
        .thermal .r-head span:not(:first-child), .thermal .r-nums span { text-align: end; }
        .thermal .r-item { padding: 3px 0; break-inside: avoid; }
        .thermal .r-name { font-size: 10.5px; line-height: 1.35; overflow-wrap: anywhere; }
        .thermal .r-totals { font-size: 10px; }
        .thermal .r-tline { display: flex; justify-content: space-between; gap: 6px; line-height: 1.7; }
        .thermal .r-footer { text-align: center; font-size: 9px; line-height: 1.55; padding-top: 2px; }
        .thermal .r-shop { font-weight: 700; font-size: 11px; margin-top: 3px; }
        .thermal .r-phone { font-size: 10px; }'''
s = s.replace(old_css, new_css, 1)
open(p, 'w', encoding='utf-8').write(s)
print('thermal layout replaced')

# ---- settings allowlist ----
p = 'worker/api2.ts'
s = open(p, encoding='utf-8').read()
old = '"storefront_currency", "storefront_products", "virustotal_key", "audit_retention_days",'
assert s.count(old) == 1
new = ('"storefront_currency", "storefront_products", "virustotal_key", "audit_retention_days",\n'
       '        "receipt_logo", "receipt_cashier", "receipt_shift", "receipt_footer", "receipt_shop", "receipt_phone",')
s = s.replace(old, new, 1)
open(p, 'w', encoding='utf-8').write(s)
print('allowlist ok')

# ---- i18n: receipt labels ----
p = 'src/i18n.ts'
s = open(p, encoding='utf-8').read()
en = '''  receipt: {
    date: "Date",
    cashier: "Cashier",
    shift: "Shift",
    bon: "Bon",
    item: "Item",
    price: "Price",
    qty: "Qty",
    line: "Total",
    net: "Net",
    gross: "Total",
    paid: "Paid",
    due: "Remaining",
    discount: "Discount",
  },
'''
ar = '''  receipt: {
    date: "التاريخ",
    cashier: "الكاشير",
    shift: "وردية",
    bon: "بون",
    item: "اسم الصنف",
    price: "السعر",
    qty: "الكمية",
    line: "الاجمالي",
    net: "الصافي",
    gross: "الاجمالي",
    paid: "المدفوع",
    due: "المتبقي",
    discount: "الخصم",
  },
'''
s = s.replace('  label: {\n    title: "Print label",', en + '  label: {\n    title: "Print label",', 1)
s = s.replace('  label: {\n    title: "طباعة باركود",', ar + '  label: {\n    title: "طباعة باركود",', 1)
# settings labels for the receipt card
s = s.replace('    storefrontWhatsapp: "WhatsApp",', '''    storefrontWhatsapp: "WhatsApp",
    receiptTitle: "80 mm receipt",
    receiptHint: "These values print on the receipt header and footer. Empty fields fall back to the workspace name.",
    receiptLogo: "Logo",
    receiptLogoHint: "A square or wide image up to 46 x 18 mm. Upload a file or paste a link.",
    receiptLogoUpload: "Upload image",
    receiptLogoClear: "Remove",
    receiptCashier: "Cashier name",
    receiptShift: "Shift number",
    receiptFooter: "Branch addresses (one per line)",
    receiptShop: "Shop name on the receipt",
    receiptPhone: "Phone on the receipt",''', 1)
s = s.replace('    storefrontWhatsapp: "واتساب",', '''    storefrontWhatsapp: "واتساب",
    receiptTitle: "إيصال ٨٠ مم",
    receiptHint: "القيم دي بتطبع في أول وآخر الإيصال. أي خانة فاضية بترجع لاسم مساحة العمل.",
    receiptLogo: "اللوجو",
    receiptLogoHint: "صورة مربعة أو عريضة لحد ٤٦ × ١٨ مم. ارفع ملف أو الصق لينك.",
    receiptLogoUpload: "ارفع صورة",
    receiptLogoClear: "شيل",
    receiptCashier: "اسم الكاشير",
    receiptShift: "رقم الوردية",
    receiptFooter: "عناوين الفروع (سطر لكل فرع)",
    receiptShop: "اسم المحل على الإيصال",
    receiptPhone: "التليفون على الإيصال",''', 1)
open(p, 'w', encoding='utf-8').write(s)
print('i18n ok')
