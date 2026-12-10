import io, sys

def patch(path, pairs):
    s = io.open(path, encoding='utf-8').read()
    for old, new in pairs:
        if s.count(old) != 1:
            sys.exit(f'ANCHOR {s.count(old)}x in {path}: {old[:80]!r}')
        s = s.replace(old, new, 1)
    io.open(path, 'w', encoding='utf-8').write(s)
    print('patched', path)

# ── App: the cashier screen joins the shell ─────────────────────────────────
patch('src/App.tsx', [
    ('''const Products = lazy(() => import("./pages/Products"));''',
     '''const Products = lazy(() => import("./pages/Products"));
const POS = lazy(() => import("./pages/POS"));'''),
    ('''  { key: "invoices", path: "/invoices", icon: "invoices" },''',
     '''  { key: "pos", path: "/pos", icon: "store" },
  { key: "invoices", path: "/invoices", icon: "invoices" },'''),
    ('''    case "invoices":
      return <Invoices id={parts[1]} />;''',
     '''    case "pos":
      return <POS />;
    case "invoices":
      return <Invoices id={parts[1]} />;'''),
])

# ── Inventory: barcode field and a scan box ─────────────────────────────────
patch('src/pages/Products.tsx', [
    ('''type Form = {
  id: string;
  code: string;''',
     '''type Form = {
  id: string;
  code: string;
  barcode: string;'''),
    ('''const blankForm = (code = ""): Form => ({
  id: "",
  code,''',
     '''const blankForm = (code = ""): Form => ({
  id: "",
  code,
  barcode: "",'''),
    ('''const toForm = (p: any): Form => ({
  id: p.id,
  code: p.code || "",''',
     '''const toForm = (p: any): Form => ({
  id: p.id,
  code: p.code || "",
  barcode: p.barcode || "",'''),
    ('''      const body = {
        code: form.code.trim() || undefined,''',
     '''      const body = {
        code: form.code.trim() || undefined,
        barcode: form.barcode.trim(),'''),
    ('''            <Field label={t("products.category")}>
              <Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Shirts" />
            </Field>''',
     '''            <Field label={t("products.barcode")} hint={t("products.barcodeHint")}>
              <Input
                value={form.barcode}
                onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                placeholder="6221031001234"
                dir="ltr"
                style={{ fontFamily: "ui-monospace, monospace" }}
              />
            </Field>
            <Field label={t("products.category")}>
              <Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Shirts" />
            </Field>'''),
    ('''  const [q, setQ] = useState("");''',
     '''  const [q, setQ] = useState("");
  const [scanCode, setScanCode] = useState("");'''),
    ('''  const adjust = async (product: any, delta: number) => {''',
     '''  // A scanner types a code here and presses Enter: the item that carries it
  // opens for editing. An unknown code opens a new item with the code filled in,
  // so a shelf item can be added the moment it is first scanned.
  const scanLookup = async (raw: string) => {
    const code = raw.trim();
    setScanCode("");
    if (!code) return;
    try {
      const res = await api.get<any>(`/api/products/lookup?code=${encodeURIComponent(code)}`);
      setForm(toForm(res.product));
    } catch (e: any) {
      if (e.status !== 404) {
        toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
        return;
      }
      const fresh = blankForm();
      fresh.barcode = code;
      try {
        const next = await api.get<{ code: string }>("/api/products/next-code");
        fresh.code = next.code;
      } catch {
        /* the server assigns the code on save anyway */
      }
      setForm(fresh);
      toast.push(t("products.scanNew"), "error");
    }
  };

  const adjust = async (product: any, delta: number) => {'''),
    ('''        <Button onClick={() => load(q)}>{t("common.search")}</Button>
      </div>''',
     '''        <Button onClick={() => load(q)}>{t("common.search")}</Button>
        <div className="search-field" title={t("products.scanHint")}>
          <Icon name="store" size={15} />
          <input
            className="input"
            placeholder={t("products.scan")}
            value={scanCode}
            onChange={(e) => setScanCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              scanLookup(scanCode);
            }}
          />
        </div>
      </div>'''),
])

# ── POS styles ──────────────────────────────────────────────────────────────
css = '''
/* Cashier screen: the scan box owns the keyboard, the numbers stay readable
   from a step back, and a short line says so in red without a popup. */
.pos-scan { margin-bottom: 14px; }
.pos-quick { margin-bottom: 14px; }
.pos-qty { width: 64px; text-align: center; }
.pos-short { color: #b42318; font-size: 12px; margin-top: 4px; }
.pos-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 14px 16px;
  border-top: 1px solid var(--line);
}
.pos-total { display: flex; align-items: baseline; gap: 10px; font-size: 13px; color: #6b6480; }
.pos-total strong { font-size: 22px; color: #151220; }
.pos-scanning { position: fixed; inset-block-end: 16px; inset-inline-end: 16px; }
'''
s = io.open('src/styles.css', encoding='utf-8').read()
io.open('src/styles.css', 'w', encoding='utf-8').write(s + css)
print('patched src/styles.css')
