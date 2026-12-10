import io, sys

def patch(path, pairs):
    s = io.open(path, encoding='utf-8').read()
    for old, new in pairs:
        if s.count(old) != 1:
            sys.exit(f'ANCHOR {s.count(old)}x in {path}: {old[:70]!r}')
        s = s.replace(old, new, 1)
    io.open(path, 'w', encoding='utf-8').write(s)
    print('patched', path)

# ── worker: settings allowlist, no VAT by default ────────────────────────────
patch('worker/api2.ts', [
    ('''        "receipt_logo", "receipt_cashier", "receipt_shift", "receipt_footer", "receipt_shop", "receipt_phone",''',
     '''        "receipt_logo", "receipt_cashier", "receipt_shift", "receipt_footer", "receipt_shop", "receipt_phone",
        "receipt_title_ar", "receipt_title_en", "invoice_tax_rate",'''),
    ('''body.currency || "EGP", status, Number(body.tax_rate ?? 14),''',
     '''body.currency || "EGP", status, Number(body.tax_rate ?? 0),'''),
])

# ── print sheet: logo height, no tax row at zero, right gross/net meaning ────
patch('src/pages/InvoicePrint.tsx', [
    ('''        .thermal .r-logo-img { max-width: 46mm; max-height: 18mm; object-fit: contain; display: block; margin: 0 auto 3px; }''',
     '''        .thermal .r-logo-img { height: 11mm; width: auto; max-width: 62mm; object-fit: contain; display: block; margin: 0 auto 4px; }'''),
    ('''                  <Row label={`${t("common.tax")} (${invoice.tax_rate}%)`} value={money(totals.tax, cur, locale)} />''',
     '''                  {Number(totals.tax) > 0 ? (
                    <Row label={`${t("common.tax")} (${invoice.tax_rate}%)`} value={money(totals.tax, cur, locale)} />
                  ) : null}'''),
    ('''              <div className="r-totals">
                <div className="r-tline">
                  <span>{t("receipt.net")}: <strong>{money(totals.subtotal, cur, locale)}</strong></span>
                  <span>{t("receipt.gross")}: <strong>{money(totals.total, cur, locale)}</strong></span>
                </div>''',
     '''              <div className="r-totals">
                <div className="r-tline">
                  <span>{t("receipt.net")}: <strong>{money(totals.total, cur, locale)}</strong></span>
                  <span>{t("receipt.gross")}: <strong>{money(totals.subtotal, cur, locale)}</strong></span>
                </div>
                {Number(totals.tax) > 0 ? (
                  <div className="r-tline">
                    <span>{t("common.tax")} ({invoice.tax_rate}%): <strong>{money(totals.tax, cur, locale)}</strong></span>
                  </div>
                ) : null}'''),
])

# ── invoice screen: tax default from settings, canvas receipt totals ─────────
patch('src/pages/Invoices.tsx', [
    ('''    currency: currency,
    tax_rate: 14,''',
     '''    currency: currency,
    tax_rate: Number(boot.settings.invoice_tax_rate ?? 0),'''),
    ('''    lines.push({ text: `${t("common.subtotal")}: ${money(totals.subtotal, cur, locale)}`, size: 20, align: "right", gap: 8 });
    lines.push({ text: `${t("common.tax")} ${invoice.tax_rate}%: ${money(totals.tax, cur, locale)}`, size: 20, align: "right" });
    lines.push({ text: `${t("common.total")}: ${money(totals.total, cur, locale)}`, size: 26, bold: true, align: "right", gap: 8 });''',
     '''    lines.push({ text: `${t("receipt.gross")}: ${money(totals.subtotal, cur, locale)}`, size: 20, align: "right", gap: 8 });
    if (Number(invoice.discount) > 0) {
      lines.push({ text: `${t("receipt.discount")}: ${money(Number(invoice.discount), cur, locale)}`, size: 20, align: "right" });
    }
    if (Number(totals.tax) > 0) {
      lines.push({ text: `${t("common.tax")} ${invoice.tax_rate}%: ${money(totals.tax, cur, locale)}`, size: 20, align: "right" });
    }
    lines.push({ text: `${t("receipt.net")}: ${money(totals.total, cur, locale)}`, size: 26, bold: true, align: "right", gap: 8 });'''),
])

# ── POS: settings tax, receipt totals in his paper's order ───────────────────
patch('src/pages/POS.tsx', [
    ('''  const { t, locale, currency, can, navigate } = useApp();''',
     '''  const { t, locale, currency, can, navigate, boot } = useApp();'''),
    ('''        status: "paid",
        currency,
        tax_rate: 0,''',
     '''        status: "paid",
        currency,
        tax_rate: Number(boot.settings.invoice_tax_rate ?? 0),'''),
    ('''    out.push({ text: `الصافي   ${money(totals.subtotal, cur, locale)}   |   الاجمالي   ${money(totals.total, cur, locale)}`, size: 20, bold: true, align: "right" });''',
     '''    out.push({ text: `الصافي   ${money(totals.total, cur, locale)}   |   الاجمالي   ${money(totals.subtotal, cur, locale)}`, size: 20, bold: true, align: "right" });
    if (Number(totals.tax) > 0) {
      out.push({ text: `الضريبة ${invoice.tax_rate}%   ${money(totals.tax, cur, locale)}`, size: 18, align: "right" });
    }'''),
])

# ── settings card: tax rate field, logo hint ────────────────────────────────
patch('src/pages/Settings.tsx', [
    ('''            <Field label={t("settings.receiptFooter")} className="span-2">''',
     '''            <Field label={t("settings.taxRate")} hint={t("settings.taxRateHint")}>
              <Input
                type="number"
                min="0"
                value={settings.invoice_tax_rate ?? "0"}
                disabled={!editable}
                onChange={(e) => setSettings({ ...settings, invoice_tax_rate: e.target.value })}
              />
            </Field>
            <Field label={t("settings.receiptFooter")} className="span-2">'''),
])
