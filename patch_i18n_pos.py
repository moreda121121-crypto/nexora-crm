import io, sys

def patch(path, pairs):
    s = io.open(path, encoding='utf-8').read()
    for old, new in pairs:
        if s.count(old) != 1:
            sys.exit(f'ANCHOR {s.count(old)}x in {path}: {old[:80]!r}')
        s = s.replace(old, new, 1)
    io.open(path, 'w', encoding='utf-8').write(s)
    print('patched', path)

# ── POS: t() takes one argument, so build the variable text in the template ──
patch('src/pages/POS.tsx', [
    ('''          <strong>{t("pos.unknown", { code: unknown })}</strong>''',
     '''          <strong>{t("pos.unknown")}: <code>{unknown}</code></strong>'''),
    ('''                      {over ? <div className="pos-short">{t("pos.shortLine", { left: String(left) })}</div> : null}''',
     '''                      {over ? <div className="pos-short">{t("pos.shortAvailable")}: {left}</div> : null}'''),
    ('''            <strong>{t("pos.saleDone", { number: lastSale.data.invoice.number })}</strong>''',
     '''            <strong>{t("pos.saleDone")} · {lastSale.data.invoice.number}</strong>'''),
    ('''                    {row.name} {row.variant ? `(${row.variant})` : ""} — {t("pos.shortRow", { wanted: String(row.wanted), had: String(row.had) })}''',
     '''                    {row.name} {row.variant ? `(${row.variant})` : ""}: {row.wanted} / {row.had}'''),
])

# ── i18n: new labels, merged so the big dictionary blocks stay untouched ────
added = '''
// Labels added after the first dictionary pass, merged in rather than editing
// the large blocks above. Same shape, so translate() reads them the same way.
const added: Record<Locale, any> = {
  en: {
    nav: { pos: "Cashier" },
    pos: {
      title: "Cashier",
      subtitle: "Scan an item, take the money, print the 80 mm receipt.",
      scan: "Scan or type a code",
      scanHint:
        "A USB barcode scanner in keyboard mode types into this box and ends with Enter. The cursor comes back here after every action, so one scan adds one item.",
      scanPlaceholder: "Scan the barcode or type the item code",
      noPrinter:
        "Direct USB printing is not available in this browser. The sale is saved and the receipt can be printed from the invoice page.",
      notFound: "No item carries this code.",
      unknown: "New code",
      unknownHint: "Nothing in the inventory carries this code. Add the item now and it joins the sale.",
      quickAdd: "Add item and continue",
      needProductsPerm: "Adding an item needs inventory permission.",
      needFinancePerm: "Your role cannot create invoices.",
      empty: "Nothing scanned yet",
      emptyHint: "Scan the first item to start the sale.",
      colItem: "Item",
      colPrice: "Price",
      colQty: "Qty",
      colTotal: "Total",
      oneSize: "One size",
      qtyUp: "One more",
      qtyDown: "One less",
      total: "Total",
      clear: "Clear",
      complete: "Finish sale and print",
      shortAvailable: "Available",
      shortAfter: "Stock is short on these lines, and the count went to zero:",
      printed: "Receipt sent to the printer and the drawer opened.",
      printSkipped: "Sale saved. The receipt did not print.",
      saleDone: "Sale saved",
      openInvoice: "Open the invoice",
    },
    products: {
      barcode: "Barcode",
      barcodeHint: "The number printed on the supplier's label. Scanning it finds the item.",
      barcodeTaken: "Another item already carries this barcode.",
      scan: "Scan to find an item",
      scanHint: "Scan a label to open that item. An unknown code opens a new item with the code filled in.",
      scanNew: "No item carries this code, so a new item opened with it filled in.",
    },
    settings: {
      receiptTitle: "80 mm receipt",
      receiptHint: "What prints on the cashier's 80 mm receipt. The logo, the shop name and the branch lines all change here.",
      receiptLogo: "Receipt logo",
      receiptLogoHint: "A wide PNG with a transparent background prints cleanest. Upload it from the phone and it prints 11 mm tall, whatever size the picture is.",
      receiptLogoClear: "Remove logo",
      receiptLogoTooBig: "That picture is too large. Choose one under 200 KB.",
      receiptTitleAr: "Company name in Arabic",
      receiptTitleEn: "Company name in English",
      receiptCashier: "Cashier name",
      receiptShift: "Shift",
      receiptShop: "Shop name in the footer",
      receiptPhone: "Shop phone",
      receiptFooter: "Footer lines, one per line",
      taxRate: "Tax rate %",
      taxRateHint: "Zero means no tax at all, and no tax line prints on the receipt.",
    },
  },
  ar: {
    nav: { pos: "الكاشير" },
    pos: {
      title: "الكاشير",
      subtitle: "امسح الصنف، اقبض الفلوس، واطبع إيصال ٨٠ مم.",
      scan: "امسح الباركود أو اكتب الكود",
      scanHint:
        "سكانر الباركود اللي بيشتغل زي الكيبورد بيكتب في الخانة دي وبينتهي بـ Enter. المؤشر بيرجع لها بعد كل خطوة، فالمرة الواحدة بتضيف صنف واحد.",
      scanPlaceholder: "امسح الباركود أو اكتب كود الصنف",
      noPrinter:
        "الطباعة المباشرة USB مش متاحة في المتصفح ده. البيعة بتتحفظ والإيصال يتطبع من صفحة الفاتورة.",
      notFound: "مفيش صنف بالكود ده.",
      unknown: "كود جديد",
      unknownHint: "مفيش صنف في المخزن بالكود ده. ضيفه دلوقتي ويدخل البيعة على طول.",
      quickAdd: "أضف الصنف وكمّل",
      needProductsPerm: "إضافة صنف محتاجة صلاحية المخزن.",
      needFinancePerm: "دورك مش مسموح له يعمل فواتير.",
      empty: "مفيش حاجة متسجلة",
      emptyHint: "امسح أول صنف تبدأ البيع.",
      colItem: "الصنف",
      colPrice: "السعر",
      colQty: "الكمية",
      colTotal: "الاجمالي",
      oneSize: "مقاس واحد",
      qtyUp: "زوّد واحد",
      qtyDown: "قلل واحد",
      total: "الاجمالي",
      clear: "تفريغ",
      complete: "إتمام البيع والطباعة",
      shortAvailable: "المتاح",
      shortAfter: "المخزون أقل من المطلوب في الأصناف دي، والرصيد بقى صفر:",
      printed: "الإيصال راح للطابعة والدرج اتفتح.",
      printSkipped: "البيعة اتحفظت، والإيصال مطبعش.",
      saleDone: "البيعة اتحفظت",
      openInvoice: "افتح الفاتورة",
    },
    products: {
      barcode: "الباركود",
      barcodeHint: "الرقم اللي على استيكر المورد. لو مسحته بيفتح الصنف.",
      barcodeTaken: "فيه صنف تاني بالباركود ده.",
      scan: "امسح للوصول لصنف",
      scanHint: "امسح الاستيكر يفتح الصنف. الكود اللي مش موجود بيفتح صنف جديد وهو مكتوب فيه.",
      scanNew: "مفيش صنف بالكود ده، فاتح صنف جديد والكود مكتوب فيه.",
    },
    settings: {
      receiptTitle: "إيصال ٨٠ مم",
      receiptHint: "الكلام اللي بيطلع على إيصال الكاشير ٨٠ مم. اللوجو واسم المحل وسطور الفروع كلها بتتغير من هنا.",
      receiptLogo: "لوجو الإيصال",
      receiptLogoHint: "صورة عريضة بخلفية شفافة PNG بتطلع أنضف. ارفعها من الموبايل على طول، وبتطبع بارتفاع ١١ مم مهما كان مقاس الصورة.",
      receiptLogoClear: "شيل اللوجو",
      receiptLogoTooBig: "الصورة كبيرة أوي. اختار صورة أقل من ٢٠٠ كيلو.",
      receiptTitleAr: "اسم الشركة بالعربي",
      receiptTitleEn: "اسم الشركة بالإنجليزي",
      receiptCashier: "اسم الكاشير",
      receiptShift: "الوردية",
      receiptShop: "اسم المحل في الفوتر",
      receiptPhone: "تليفون المحل",
      receiptFooter: "سطور الفوتر، كل سطر لوحده",
      taxRate: "نسبة الضريبة %",
      taxRateHint: "صفر يعني مفيش ضريبة خالص، ومفيش سطر ضريبة على الإيصال.",
    },
  },
};

const mergeLabels = (target: any, source: any) => {
  for (const key of Object.keys(source)) {
    const value = source[key];
    if (value && typeof value === "object") {
      target[key] = target[key] || {};
      mergeLabels(target[key], value);
    } else {
      target[key] = value;
    }
  }
};
mergeLabels(dict.en, added.en);
mergeLabels(dict.ar, added.ar);
'''

patch('src/i18n.ts', [
    ('dict.ar = ar;\n', 'dict.ar = ar;\n' + added),
])
