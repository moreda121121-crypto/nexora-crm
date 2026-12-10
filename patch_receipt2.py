p = 'src/pages/InvoicePrint.tsx'
s = open(p, encoding='utf-8').read()

# header: logo slot above the text, and the text renders even when the slot is empty
old_header = '''              {receiptLogo ? (
                <div className="r-logo">
                  <img src={receiptLogo} alt="" />
                </div>
              ) : null}
'''
new_header = '''              <div className="r-header">
                {receiptLogo ? <img className="r-logo-img" src={receiptLogo} alt="" /> : null}
                <div className="r-title">{receiptTitleAr}</div>
                {receiptTitleEn ? <div className="r-title-en">{receiptTitleEn}</div> : null}
              </div>
'''
assert s.count(old_header) == 1
s = s.replace(old_header, new_header, 1)

old_defaults = '''  const receiptLogo = String(settings.receipt_logo || "");
  const receiptCashier = String(settings.receipt_cashier || settings.workspace_name || "");
  const receiptShift = String(settings.receipt_shift || "1");
  const receiptShop = String(settings.receipt_shop || settings.workspace_name || "NEXORA");
  const receiptPhone = String(settings.receipt_phone || settings.storefront_whatsapp || "");
  const receiptFooterLines = String(settings.receipt_footer || "")
    .split("\\n")'''
new_defaults = '''  const receiptLogo = String(settings.receipt_logo || "");
  const receiptCashier = String(settings.receipt_cashier || settings.workspace_name || "");
  const receiptShift = String(settings.receipt_shift || "1");
  const receiptTitleAr = String(settings.receipt_title_ar || "شركة عمر افندي");
  const receiptTitleEn = String(settings.receipt_title_en ?? "OMAR EFFENDI QUALITY WAY");
  const receiptShop = String(settings.receipt_shop || receiptTitleAr);
  const receiptPhone = String(settings.receipt_phone || "");
  const receiptFooterLines = String(
    settings.receipt_footer ||
      "دروج الاول: شارع مؤسسة الزكاة امام كوبري ابروج\\nDokkan Adam 01119072247"
  )
    .split("\\n")'''
assert s.count(old_defaults) == 1
s = s.replace(old_defaults, new_defaults, 1)

old_css = '''        .thermal .r-logo { text-align: center; padding: 2px 0 6px; }
        .thermal .r-logo img { max-width: 46mm; max-height: 18mm; object-fit: contain; }'''
new_css = '''        .thermal .r-header { text-align: center; padding: 2px 0 6px; }
        .thermal .r-logo-img { max-width: 46mm; max-height: 18mm; object-fit: contain; display: block; margin: 0 auto 3px; }
        .thermal .r-title { font-size: 15px; font-weight: 800; letter-spacing: 0.01em; }
        .thermal .r-title-en { font-size: 8.5px; letter-spacing: 0.08em; text-transform: uppercase; margin-top: 1px; }'''
assert s.count(old_css) == 1
s = s.replace(old_css, new_css, 1)
open(p, 'w', encoding='utf-8').write(s)
print('header + defaults ok')

# ---- settings UI: the receipt card, after the storefront card ----
p = 'src/pages/Settings.tsx'
s = open(p, encoding='utf-8').read()
anchor = '''            <Field label={t("settings.storefrontProducts")} hint={t("settings.storefrontProductsHint")} className="span-2">'''
assert s.count(anchor) == 1
card = '''            <Field label={t("settings.storefrontProducts")} hint={t("settings.storefrontProductsHint")} className="span-2">'''
# insert a whole new section after the storefront block closes; find the closing of that card
marker = '''          </div>
        </div>'''
# place the receipt card right before the storefront card instead: simplest is a new section after this card's closing tags
idx = s.index(anchor)
close = s.index(marker, idx)
insert_at = close + len(marker)
receipt_card = '''

        <div className="card">
          <div className="card-head">
            <div>
              <h3>{t("settings.receiptTitle")}</h3>
              <p className="small muted">{t("settings.receiptHint")}</p>
            </div>
          </div>
          <div className="form-grid">
            <Field label={t("settings.receiptLogo")} hint={t("settings.receiptLogoHint")} className="span-2">
              <div className="row" style={{ gap: 8, alignItems: "center" }}>
                {settings.receipt_logo ? (
                  <img src={settings.receipt_logo} alt="" style={{ height: 40, maxWidth: 120, objectFit: "contain", border: "1px solid var(--line)", borderRadius: 8, background: "#fff" }} />
                ) : null}
                <input
                  type="file"
                  accept="image/*"
                  disabled={!editable}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 200 * 1024) {
                      toast.push(t("settings.receiptLogoTooBig"), "error");
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => setSettings({ ...settings, receipt_logo: String(reader.result || "") });
                    reader.readAsDataURL(file);
                  }}
                />
                {settings.receipt_logo ? (
                  <Button size="sm" variant="ghost" icon="trash" onClick={() => setSettings({ ...settings, receipt_logo: "" })}>
                    {t("settings.receiptLogoClear")}
                  </Button>
                ) : null}
              </div>
            </Field>
            <Field label={t("settings.receiptTitleAr")}>
              <Input value={settings.receipt_title_ar ?? "شركة عمر افندي"} disabled={!editable} onChange={(e) => setSettings({ ...settings, receipt_title_ar: e.target.value })} />
            </Field>
            <Field label={t("settings.receiptTitleEn")}>
              <Input value={settings.receipt_title_en ?? "OMAR EFFENDI QUALITY WAY"} disabled={!editable} dir="ltr" onChange={(e) => setSettings({ ...settings, receipt_title_en: e.target.value })} />
            </Field>
            <Field label={t("settings.receiptCashier")}>
              <Input value={settings.receipt_cashier || ""} disabled={!editable} onChange={(e) => setSettings({ ...settings, receipt_cashier: e.target.value })} />
            </Field>
            <Field label={t("settings.receiptShift")}>
              <Input value={settings.receipt_shift || "1"} disabled={!editable} onChange={(e) => setSettings({ ...settings, receipt_shift: e.target.value })} />
            </Field>
            <Field label={t("settings.receiptShop")}>
              <Input value={settings.receipt_shop || ""} disabled={!editable} onChange={(e) => setSettings({ ...settings, receipt_shop: e.target.value })} />
            </Field>
            <Field label={t("settings.receiptPhone")}>
              <Input value={settings.receipt_phone || ""} disabled={!editable} dir="ltr" onChange={(e) => setSettings({ ...settings, receipt_phone: e.target.value })} />
            </Field>
            <Field label={t("settings.receiptFooter")} className="span-2">
              <Textarea
                rows={3}
                value={settings.receipt_footer ?? "دروج الاول: شارع مؤسسة الزكاة امام كوبري ابروج\\nDokkan Adam 01119072247"}
                disabled={!editable}
                onChange={(e) => setSettings({ ...settings, receipt_footer: e.target.value })}
              />
            </Field>
          </div>
        </div>'''
s = s[:insert_at] + receipt_card + s[insert_at:]
open(p, 'w', encoding='utf-8').write(s)
print('settings card ok')

# ---- i18n: the two new field labels ----
p = 'src/i18n.ts'
s = open(p, encoding='utf-8').read()
s = s.replace('''    receiptShop: "Shop name on the receipt",''','''    receiptTitleAr: "Company name (Arabic)",
    receiptTitleEn: "Company name (English)",
    receiptLogoTooBig: "That image is over 200 KB. Use a smaller file.",
    receiptShop: "Shop name on the receipt",''',1)
s = s.replace('''    receiptShop: "اسم المحل على الإيصال",''','''    receiptTitleAr: "اسم الشركة (عربي)",
    receiptTitleEn: "اسم الشركة (انجليزي)",
    receiptLogoTooBig: "الصورة أكبر من ٢٠٠ كيلو. استخدم ملف أصغر.",
    receiptShop: "اسم المحل على الإيصال",''',1)
open(p, 'w', encoding='utf-8').write(s)
print('i18n fields ok')
