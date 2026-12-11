import React, { useEffect, useMemo, useState } from "react";
import { api, money, num } from "../api";
import { useApp } from "../App";
import { Button, EmptyState, Field, Icon, Input, Modal, Pill, Select, Spinner, Textarea, useToast } from "../ui";
import { describePrintFailure, sendBytes, serialPrintSupported, usbPrintSupported } from "../escpos";
import { buildLabelRaster } from "../labelRaster";
import { labelPrinters, printerById } from "../printers";

const PRESETS = ["50x30", "60x40", "70x40", "80x50", "40x30"];

type Photo = string;
type Form = {
  id: string;
  code: string;
  barcode: string;
  name: string;
  name_ar: string;
  category: string;
  description: string;
  description_ar: string;
  price: string;
  cost: string;
  stock: string;
  low_stock: string;
  sizes: string;
  sizeStock: Record<string, string>;
  colours: string;
  photos: Photo[];
  active: boolean;
};

const blankForm = (code = ""): Form => ({
  id: "",
  code,
  barcode: "",
  name: "",
  name_ar: "",
  category: "",
  description: "",
  description_ar: "",
  price: "",
  cost: "",
  stock: "0",
  low_stock: "3",
  sizes: "",
  sizeStock: {},
  colours: "",
  photos: [],
  active: true,
});

const toForm = (p: any): Form => ({
  id: p.id,
  code: p.code || "",
  barcode: p.barcode || "",
  name: p.name || "",
  name_ar: p.name_ar || "",
  category: p.category || "",
  description: p.description || "",
  description_ar: p.description_ar || "",
  price: String(p.price ?? ""),
  cost: String(p.cost ?? ""),
  stock: String(p.stock ?? 0),
  low_stock: String(p.low_stock ?? 3),
  sizes: (p.sizes || []).join(", "),
  sizeStock: Object.fromEntries(Object.entries(p.size_stock || {}).map(([size, qty]) => [size, String(qty)])),
  colours: (p.colours || []).map((c: any) => `${c.name}${c.hex ? `:${c.hex}` : ""}`).join(", "),
  photos: p.photos || [],
  active: p.active !== false,
});

const splitList = (value: string) =>
  value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const parseColours = (value: string) =>
  splitList(value).map((chunk) => {
    const [name, hex] = chunk.split(":").map((s) => s.trim());
    return { name, hex: hex || "#888888" };
  });

// ── CSV import ───────────────────────────────────────────────────────────────
// A shop's opening stock arrives as a spreadsheet saved as CSV. Headers are
// matched by name in English or Arabic, and sizes/colours accept the same
// separators people already type (commas, pipes or semicolons).
const HEADER_ALIASES: Record<string, string[]> = {
  name: ["name", "product", "product name", "item", "الاسم", "اسم المنتج", "اسم", "الصنف"],
  name_ar: ["name_ar", "name ar", "arabic name", "الاسم بالعربي", "الاسم العربي", "اسم عربي"],
  code: ["code", "sku", "item code", "الكود", "كود", "كود الصنف"],
  category: ["category", "التصنيف", "الفئة", "القسم"],
  price: ["price", "sale price", "السعر", "سعر البيع"],
  cost: ["cost", "التكلفة", "سعر التكلفة"],
  stock: ["stock", "qty", "quantity", "on hand", "الكمية", "المخزون", "العدد"],
  low_stock: ["low_stock", "low stock", "reorder", "حد المخزون", "الحد الأدنى"],
  sizes: ["sizes", "size", "المقاسات", "مقاسات", "المقاس"],
  size_stock: ["size_stock", "size stock", "sizes stock", "كميات المقاسات", "الكمية لكل مقاس"],
  colours: ["colours", "colors", "color", "colour", "الألوان", "الالوان", "اللون"],
  description: ["description", "details", "الوصف", "التفاصيل"],
};
const CSV_FIELDS = ["name", "name_ar", "code", "category", "price", "cost", "stock", "low_stock", "sizes", "size_stock", "colours", "description"];

const splitCell = (value: string) => value.split(/[|;,]/).map((part) => part.trim()).filter(Boolean);

function parseCsvRows(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, "");
  const firstLine = input.split(/\r?\n/)[0] || "";
  const counts: [string, number][] = [[",", (firstLine.match(/,/g) || []).length], [";", (firstLine.match(/;/g) || []).length], ["\t", (firstLine.match(/\t/g) || []).length]];
  counts.sort((a, b) => b[1] - a[1]);
  const delimiter = counts[0][1] > 0 ? counts[0][0] : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === delimiter) {
      row.push(cell);
      cell = "";
      continue;
    }
    if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    if (ch === "\r") continue;
    cell += ch;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

function parseProductCsv(text: string): any[] {
  const rows = parseCsvRows(text);
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const index: Record<string, number> = {};
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const at = header.findIndex((h) => aliases.includes(h));
    if (at >= 0) index[field] = at;
  }
  const hasHeader = index.name !== undefined;
  if (!hasHeader) CSV_FIELDS.forEach((field, i) => (index[field] = i));
  const body = hasHeader ? rows.slice(1) : rows;
  const out: any[] = [];
  for (const row of body) {
    const pick = (field: string) => (index[field] !== undefined ? String(row[index[field]] ?? "").trim() : "");
    const name = pick("name");
    if (!name) continue;
    const size_stock: Record<string, number> = {};
    for (const part of splitCell(pick("size_stock"))) {
      const [size, qty] = part.split(/[:=]/).map((piece) => piece.trim());
      if (size) size_stock[size] = Math.max(0, Math.trunc(Number(qty) || 0));
    }
    out.push({
      name,
      name_ar: pick("name_ar"),
      code: pick("code"),
      category: pick("category"),
      price: Number(pick("price").replace(/[^\d.-]/g, "")) || 0,
      cost: Number(pick("cost").replace(/[^\d.-]/g, "")) || 0,
      stock: Math.max(0, Math.trunc(Number(pick("stock").replace(/[^\d.-]/g, "")) || 0)),
      low_stock: Math.max(0, Math.trunc(Number(pick("low_stock").replace(/[^\d.-]/g, "")) || 0)),
      sizes: splitCell(pick("sizes")),
      size_stock,
      colours: splitCell(pick("colours")),
      description: pick("description"),
    });
  }
  return out.slice(0, 500);
}

// Phones take 12 MP photos; the catalogue only needs a card-sized image, so the
// file is drawn onto a canvas first and stored small.
async function shrinkPhoto(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const max = 900;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas_unavailable");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.82);
}

export default function Products() {
  const { t, locale, currency, can } = useApp();
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [scanCode, setScanCode] = useState("");
  const [filter, setFilter] = useState<"" | "low" | "active">("");
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyPhoto, setBusyPhoto] = useState(false);
  const [labelFor, setLabelFor] = useState<any>(null);
  const [labelCopies, setLabelCopies] = useState("1");
  const [labelSize, setLabelSize] = useState(() => localStorage.getItem("nx_label_size_v3") || "50x30");
  const [labelPrinter, setLabelPrinter] = useState(() => localStorage.getItem("nx_label_printer") || "xp-235b");
  const [sizeFor, setSizeFor] = useState<any>(null);
  const [sizeDraft, setSizeDraft] = useState<Record<string, string>>({});
  const [sizeSaving, setSizeSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<any[]>([]);
  const [importBusy, setImportBusy] = useState(false);
  const [importResult, setImportResult] = useState<any>(null);
  const [printing, setPrinting] = useState(false);
  const canEdit = can("manage_products");

  const load = async (search = q) => {
    setLoading(true);
    try {
      setData(await api.get<any>(`/api/products${search ? `?q=${encodeURIComponent(search)}` : ""}`));
    } catch (e: any) {
      toast.push(t("error.generic"), "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load("");
  }, []);

  const openNew = async () => {
    setForm(blankForm());
    try {
      const res = await api.get<{ code: string }>("/api/products/next-code");
      setForm(blankForm(res.code));
    } catch {
      /* the server assigns the code on save anyway */
    }
  };

  const rows: any[] = useMemo(() => {
    const list = data?.rows ?? [];
    if (filter === "low") return list.filter((p: any) => p.stock <= p.low_stock);
    if (filter === "active") return list.filter((p: any) => p.active);
    return list;
  }, [data, filter]);

  const counts = data?.counts ?? {};

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length || !form) return;
    setBusyPhoto(true);
    try {
      const next = [...form.photos];
      for (const file of Array.from(files).slice(0, 4)) {
        if (!file.type.startsWith("image/")) continue;
        if (next.length >= 4) break;
        next.push(await shrinkPhoto(file));
      }
      setForm({ ...form, photos: next });
    } catch {
      toast.push(t("products.photoFailed"), "error");
    } finally {
      setBusyPhoto(false);
    }
  };

  const save = async () => {
    if (!form) return;
    if (!form.name.trim()) {
      toast.push(t("products.nameRequired"), "error");
      return;
    }
    setSaving(true);
    try {
      const sizes = splitList(form.sizes);
      const sizeStock: Record<string, number> = {};
      for (const size of sizes) {
        const raw = form.sizeStock[size];
        if (raw !== undefined && String(raw).trim() !== "") sizeStock[size] = Math.max(0, Math.trunc(Number(raw) || 0));
      }
      const body = {
        code: form.code.trim() || undefined,
        barcode: form.barcode.trim(),
        name: form.name,
        name_ar: form.name_ar,
        category: form.category,
        description: form.description,
        description_ar: form.description_ar,
        price: Number(form.price || 0),
        cost: Number(form.cost || 0),
        low_stock: Number(form.low_stock || 0),
        sizes,
        size_stock: sizes.length ? sizeStock : {},
        stock: sizes.length ? undefined : Number(form.stock || 0),
        colours: parseColours(form.colours),
        photos: form.photos,
        active: form.active,
      };
      if (form.id) await api.patch(`/api/products/${form.id}`, body);
      else await api.post("/api/products", body);
      toast.push(t("products.saved"));
      setForm(null);
      await load();
    } catch (e: any) {
      toast.push(
        e.status === 403
          ? t("error.forbidden")
          : e.code === "code_in_trash"
            ? t("products.codeInTrash")
            : e.code === "code_taken"
              ? t("products.codeTaken")
              : t("error.generic"),
        "error"
      );
    } finally {
      setSaving(false);
    }
  };

  // A scanner types a code here and presses Enter: the item that carries it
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

  const adjust = async (product: any, delta: number) => {
    try {
      await api.post(`/api/products/${product.id}/stock`, { delta });
      await load();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const remove = async (product: any) => {
    try {
      await api.del(`/api/products/${product.id}`);
      toast.push(t("products.deleted"));
      await load();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const openSizes = (product: any) => {
    const draft: Record<string, string> = {};
    for (const size of product.sizes || []) draft[size] = String(product.size_stock?.[size] ?? 0);
    setSizeDraft(draft);
    setSizeFor(product);
  };

  const saveSizes = async () => {
    if (!sizeFor) return;
    setSizeSaving(true);
    try {
      await api.patch(`/api/products/${sizeFor.id}`, { size_stock: sizeDraft });
      toast.push(t("products.sizeStockSaved"));
      setSizeFor(null);
      await load();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setSizeSaving(false);
    }
  };

  const downloadTemplate = () => {
    const header = "name,name_ar,code,category,price,cost,stock,low_stock,sizes,size_stock,colours,description";
    const sample = [
      "Linen shirt,قميص كتان,,Shirts,850,400,,3,S|M|L,S:2|M:3|L:1,Black:#111111,Light summer shirt",
      "Cotton tee,تيشيرت قطن,,Tees,450,200,12,3,S|M|L|XL,,White:#ffffff|Black:#111111,",
    ].join("\n");
    const blob = new Blob([`${header}\n${sample}\n`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "nexora-products-template.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const readImportFile = async (file: File | undefined) => {
    if (!file) return;
    setImportResult(null);
    try {
      const rows = parseProductCsv(await file.text());
      if (!rows.length) {
        setImportRows([]);
        toast.push(t("products.importEmpty"), "error");
        return;
      }
      setImportRows(rows);
    } catch {
      setImportRows([]);
      toast.push(t("products.importFailed"), "error");
    }
  };

  const runImport = async () => {
    if (!importRows.length) return;
    setImportBusy(true);
    try {
      const res = await api.post<any>("/api/products/import", { rows: importRows });
      setImportResult(res);
      toast.push(`${res.created} ${t("products.importDone")}`);
      await load();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setImportBusy(false);
    }
  };

  const [labelW, labelH] = labelSize.split("x").map(Number);
  const labelPrinterModel = printerById(labelPrinter);
  const printerMax = labelPrinterModel?.maxWidthMm ?? 60;
  const setSize = (w: number, h: number) => {
    const next = `${w}x${h}`;
    setLabelSize(next);
    localStorage.setItem("nx_label_size_v3", next);
  };

  const openLabel = (product: any) => {
    setLabelFor(product);
    setLabelCopies("1");
  };

  const printInBrowser = () => {
    if (!labelFor) return;
    localStorage.setItem("nx_label_size_v3", labelSize);
    const copies = Math.max(1, Math.min(20, Number(labelCopies) || 1));
    window.open(`/print/label/${labelFor.id}?w=${labelW}&h=${labelH}&copies=${copies}&auto=1`, "_blank", "width=560,height=460");
    setLabelFor(null);
  };

  const printDirect = async () => {
    if (!labelFor) return;
    setPrinting(true);
    try {
      const bytes = await buildLabelRaster({
        code: labelFor.code,
        name: label(labelFor),
        secondName: locale === "ar" ? labelFor.name : labelFor.name_ar,
        price: String(Math.round(Number(labelFor.price) || 0)),
        sizes: (labelFor.sizes || []).join(" "),
        copies: Math.max(1, Math.min(20, Number(labelCopies) || 1)),
        widthMm: labelW,
        heightMm: labelH,
      });
      await sendBytes(bytes);
      toast.push(t("label.sent"));
      setLabelFor(null);
    } catch (e: any) {
      const failure = describePrintFailure(e);
      toast.push(failure === "unsupported" ? t("print.unsupported") : failure === "busy" ? t("print.busy") : t("print.maybe"), "error");
    } finally {
      setPrinting(false);
    }
  };

  const label = (p: any) => (locale === "ar" && p.name_ar ? p.name_ar : p.name);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("products.title")}</h1>
          <p className="page-sub">
            {t("products.subtitle")} · {num(counts.total ?? 0, locale)} {t("products.countLabel")} ·{" "}
            {num(counts.units ?? 0, locale)} {t("products.units")} · {money(counts.retail_value ?? 0, currency, locale)}
          </p>
        </div>
        <div className="page-actions">
          <Button icon="store" onClick={() => window.open("/store", "_blank")}>
            {t("orders.openStorefront")}
          </Button>
          {canEdit ? (
            <Button icon="upload" onClick={() => { setImportRows([]); setImportResult(null); setImportOpen(true); }}>
              {t("products.import")}
            </Button>
          ) : null}
          {canEdit ? (
            <Button
              icon="printer"
              onClick={() =>
                window.open(`/print/labels?w=${labelW}&h=${labelH}&auto=1`, "_blank", "width=900,height=760")
              }
            >
              {t("label.printAll")}
            </Button>
          ) : null}
          {canEdit ? (
            <Button icon="plus" variant="primary" onClick={openNew}>
              {t("products.add")}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="tabs">
        {[
          { key: "" as const, label: t("products.all"), count: counts.total },
          { key: "active" as const, label: t("products.activeOnly"), count: counts.active_count },
          { key: "low" as const, label: t("products.lowOnly"), count: counts.low_count },
        ].map((tab) => (
          <button key={tab.key} className={`tab ${filter === tab.key ? "active" : ""}`} onClick={() => setFilter(tab.key)}>
            {tab.label}
            <em>{num(tab.count ?? 0, locale)}</em>
          </button>
        ))}
      </div>

      <div className="toolbar" style={{ marginBottom: 14 }}>
        <div className="search-field">
          <Icon name="search" size={15} />
          <input
            className="input"
            placeholder={t("products.search")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") load(q);
            }}
          />
        </div>
        <Button onClick={() => load(q)}>{t("common.search")}</Button>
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
      </div>

      <div className="table-card">
        {loading ? (
          <Spinner label={t("common.loading")} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon="store"
            title={t("products.empty")}
            hint={t("products.emptyHint")}
            action={
              canEdit ? (
                <Button variant="primary" icon="plus" onClick={openNew}>
                  {t("products.add")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>{t("products.photos")}</th>
                <th>{t("products.code")}</th>
                <th>{t("products.name")}</th>
                <th>{t("products.sizes")}</th>
                <th>{t("products.colours")}</th>
                <th style={{ textAlign: "end" }}>{t("products.price")}</th>
                <th style={{ textAlign: "end" }}>{t("products.stock")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((p: any) => {
                const out = p.stock <= 0;
                const low = !out && p.stock <= p.low_stock;
                return (
                  <tr key={p.id}>
                    <td>
                      <div className="product-thumb">
                        {p.photos?.[0] ? <img src={p.photos[0]} alt={label(p)} /> : <Icon name="store" size={16} />}
                      </div>
                    </td>
                    <td className="cell-strong" style={{ fontFamily: "ui-monospace, monospace" }}>
                      {p.code}
                    </td>
                    <td>
                      <div className="cell-name">
                        <strong>{label(p)}</strong>
                        <span>{p.category || t("products.uncategorised")}</span>
                      </div>
                    </td>
                    <td className="cell-muted">{(p.sizes || []).join(" · ") || "—"}</td>
                    <td>
                      <div className="swatches">
                        {(p.colours || []).slice(0, 6).map((c: any, i: number) => (
                          <span key={`${c.name}-${i}`} className="swatch" style={{ background: c.hex }} title={c.name} />
                        ))}
                        {(p.colours || []).length === 0 ? <span className="cell-muted">—</span> : null}
                      </div>
                    </td>
                    <td style={{ textAlign: "end", fontWeight: 600 }}>{money(p.price, p.currency || currency, locale)}</td>
                    <td style={{ textAlign: "end" }}>
                      {Object.keys(p.size_stock || {}).length ? (
                        <div className="stock-cell">
                          <Pill tone={out ? "danger" : low ? "warn" : "ok"}>{num(p.stock, locale)}</Pill>
                          <button className="icon-btn" aria-label={t("products.sizesStockTitle")} onClick={() => openSizes(p)}>
                            <Icon name="dots" size={15} />
                          </button>
                        </div>
                      ) : (
                        <div className="stock-cell">
                          {canEdit ? (
                            <button className="icon-btn" aria-label={t("products.stockDown")} onClick={() => adjust(p, -1)} disabled={out}>
                              −
                            </button>
                          ) : null}
                          <Pill tone={out ? "danger" : low ? "warn" : "ok"}>{num(p.stock, locale)}</Pill>
                          {canEdit ? (
                            <button className="icon-btn" aria-label={t("products.stockUp")} onClick={() => adjust(p, 1)}>
                              +
                            </button>
                          ) : null}
                        </div>
                      )}
                    </td>
                    <td style={{ textAlign: "end" }}>
                      <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                        <button className="icon-btn" aria-label={t("products.printLabel")} onClick={() => openLabel(p)}>
                          <Icon name="printer" size={15} />
                        </button>
                        {canEdit ? (
                          <button className="icon-btn" aria-label={t("products.edit")} onClick={() => setForm(toForm(p))}>
                            <Icon name="edit" size={15} />
                          </button>
                        ) : null}
                        {can("delete_records") ? (
                          <button className="icon-btn" aria-label={t("common.delete")} onClick={() => remove(p)}>
                            <Icon name="trash" size={15} />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? t("products.edit") : t("products.new")}
        subtitle={t("products.formHint")}
        width={720}
        footer={
          <>
            <Button onClick={() => setForm(null)}>{t("common.cancel")}</Button>
            <Button variant="primary" loading={saving} onClick={save}>
              {t("common.save")}
            </Button>
          </>
        }
      >
        {form ? (
          <div className="form-grid">
            <Field label={t("products.name")}>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Linen shirt" />
            </Field>
            <Field label={t("products.nameAr")}>
              <Input value={form.name_ar} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} placeholder="قميص كتان" />
            </Field>
            <Field label={t("products.code")} hint={t("products.codeHint")}>
              <Input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                style={{ fontFamily: "ui-monospace, monospace" }}
              />
            </Field>
            <Field label={t("products.barcode")} hint={t("products.barcodeHint")}>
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
            </Field>
            <Field label={t("products.price")}>
              <Input type="number" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
            </Field>
            <Field label={t("products.cost")}>
              <Input type="number" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />
            </Field>
            {splitList(form.sizes).length ? null : (
              <Field label={t("products.stock")}>
                <Input type="number" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} />
              </Field>
            )}
            <Field label={t("products.lowStock")}>
              <Input type="number" value={form.low_stock} onChange={(e) => setForm({ ...form, low_stock: e.target.value })} />
            </Field>
            <Field label={t("products.sizes")} hint={t("products.sizesHint")}>
              <Input value={form.sizes} onChange={(e) => setForm({ ...form, sizes: e.target.value })} placeholder="S, M, L, XL" />
            </Field>
            {splitList(form.sizes).length ? (
              <Field label={t("products.sizeStock")} hint={t("products.sizeStockHint")} className="span-2">
                <div className="size-stock-grid">
                  {splitList(form.sizes).map((size) => (
                    <label key={size} className="size-stock-cell">
                      <span>{size}</span>
                      <Input
                        type="number"
                        min="0"
                        value={form.sizeStock[size] ?? ""}
                        placeholder="0"
                        onChange={(e) => setForm({ ...form, sizeStock: { ...form.sizeStock, [size]: e.target.value } })}
                      />
                    </label>
                  ))}
                </div>
                <div className="small muted" style={{ marginTop: 6 }}>
                  {t("products.sizeStockTotal")}:{" "}
                  {num(splitList(form.sizes).reduce((sum, size) => sum + (Number(form.sizeStock[size]) || 0), 0), locale)}
                </div>
              </Field>
            ) : null}
            <Field label={t("products.colours")} hint={t("products.coloursHint")}>
              <Input value={form.colours} onChange={(e) => setForm({ ...form, colours: e.target.value })} placeholder="Black:#111111, White:#ffffff" />
            </Field>
            <Field label={t("products.photos")} hint={t("products.photosHint")} className="span-2">
              <div className="photo-row">
                {form.photos.map((src, i) => (
                  <div key={i} className="photo-slot">
                    <img src={src} alt="" />
                    <button
                      className="icon-btn"
                      aria-label={t("common.delete")}
                      onClick={() => setForm({ ...form, photos: form.photos.filter((_, j) => j !== i) })}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                ))}
                {form.photos.length < 4 ? (
                  <label className="photo-slot photo-add">
                    {busyPhoto ? <Spinner /> : <Icon name="plus" size={16} />}
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      style={{ display: "none" }}
                      onChange={(e) => addPhotos(e.target.files)}
                    />
                  </label>
                ) : null}
              </div>
            </Field>
            <Field label={t("products.description")} className="span-2">
              <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </Field>
            <Field label={t("products.active")} className="span-2">
              <button
                className={`switch ${form.active ? "on" : ""}`}
                aria-label={t("products.active")}
                onClick={() => setForm({ ...form, active: !form.active })}
              />
            </Field>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={!!labelFor}
        onClose={() => setLabelFor(null)}
        title={t("label.title")}
        subtitle={labelFor ? `${labelFor.code} · ${label(labelFor)}` : ""}
        width={480}
        footer={
          <>
            <Button onClick={() => setLabelFor(null)}>{t("common.cancel")}</Button>
            {usbPrintSupported() || serialPrintSupported() ? (
              <Button icon="printer" loading={printing} onClick={printDirect}>
                {t("label.direct")}
              </Button>
            ) : null}
            <Button variant="primary" icon="printer" onClick={printInBrowser}>
              {t("label.print")}
            </Button>
          </>
        }
      >
        <div className="form-grid">
          <Field label={t("label.printer")} hint={t("label.printerHint")}>
            <Select
              value={labelPrinter}
              onChange={(e) => {
                setLabelPrinter(e.target.value);
                localStorage.setItem("nx_label_printer", e.target.value);
              }}
              options={labelPrinters().map((p) => ({ value: p.id, label: p.name }))}
            />
          </Field>
          <Field label={t("label.size")} hint={t("label.sizeHint")}>
            <Select
              value={PRESETS.includes(labelSize) ? labelSize : "custom"}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "custom") return;
                const [w, h] = v.split("x").map(Number);
                setSize(w, h);
              }}
              options={[
                ...PRESETS.map((v) => ({ value: v, label: t(`label.size${v}`) })),
                { value: "custom", label: t("label.custom") },
              ]}
            />
          </Field>
          <Field label={t("label.width")}>
            <Input type="number" min="20" max="108" value={String(labelW)}
              onChange={(e) => setSize(Math.max(20, Math.min(108, Number(e.target.value) || 20)), labelH)} />
          </Field>
          <Field label={t("label.height")}>
            <Input type="number" min="15" max="150" value={String(labelH)}
              onChange={(e) => setSize(labelW, Math.max(15, Math.min(150, Number(e.target.value) || 15)))} />
          </Field>
          <Field label={t("label.copiesLabel")}>
            <Input type="number" min="1" max="20" value={labelCopies} onChange={(e) => setLabelCopies(e.target.value)} />
          </Field>
          {labelW > printerMax ? (
            <div className="span-2 small" style={{ color: "#b42318", fontWeight: 600 }}>
              {t("label.tooWide")} {labelPrinterModel?.name} ({labelPrinterModel?.minWidthMm}-{printerMax} mm)
            </div>
          ) : null}
          <div className="span-2 small muted">{t("label.hint")}</div>
        </div>
      </Modal>

      <Modal
        open={!!sizeFor}
        onClose={() => setSizeFor(null)}
        title={t("products.sizesStockTitle")}
        subtitle={sizeFor ? `${sizeFor.code} · ${label(sizeFor)}` : ""}
        width={480}
        footer={
          <>
            <Button onClick={() => setSizeFor(null)}>{t("common.cancel")}</Button>
            <Button variant="primary" loading={sizeSaving} onClick={saveSizes}>
              {t("common.save")}
            </Button>
          </>
        }
      >
        <div className="size-stock-grid">
          {(sizeFor?.sizes || []).map((size: string) => (
            <label key={size} className="size-stock-cell">
              <span>{size}</span>
              <Input
                type="number"
                min="0"
                value={sizeDraft[size] ?? ""}
                onChange={(e) => setSizeDraft({ ...sizeDraft, [size]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <div className="small muted" style={{ marginTop: 8 }}>
          {t("products.sizeStockTotal")}:{" "}
          {num((sizeFor?.sizes || []).reduce((sum: number, size: string) => sum + (Number(sizeDraft[size]) || 0), 0), locale)}
        </div>
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={t("products.importTitle")}
        subtitle={t("products.importHint")}
        width={640}
        footer={
          <>
            <Button onClick={() => setImportOpen(false)}>{t("common.cancel")}</Button>
            <Button icon="download" onClick={downloadTemplate}>
              {t("products.importTemplate")}
            </Button>
            <Button variant="primary" icon="upload" loading={importBusy} onClick={runImport} disabled={!importRows.length}>
              {t("products.importRun")}
            </Button>
          </>
        }
      >
        <div className="stack">
          <label className="stack" style={{ gap: 6 }}>
            <span className="small muted">{t("products.importPick")}</span>
            <input
              className="input"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => readImportFile(e.target.files?.[0])}
            />
          </label>
          {importRows.length ? (
            <div className="small">
              <strong>{num(importRows.length, locale)}</strong> {t("products.importReady")}
              <div className="table-card" style={{ marginTop: 10, maxHeight: 220, overflow: "auto" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t("products.name")}</th>
                      <th>{t("products.code")}</th>
                      <th>{t("products.price")}</th>
                      <th>{t("products.stock")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importRows.slice(0, 20).map((row, index) => (
                      <tr key={index}>
                        <td>{row.name}</td>
                        <td className="cell-muted">{row.code || "—"}</td>
                        <td>{row.price || 0}</td>
                        <td>
                          {row.stock ||
                            Object.values(row.size_stock || {}).reduce((sum: number, qty: any) => sum + Number(qty || 0), 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
          {importResult ? (
            <div className="small">
              {num(importResult.created, locale)} {t("products.importDone")}
              {importResult.skipped?.length
                ? ` · ${num(importResult.skipped.length, locale)} ${t("products.importSkipped")}`
                : ""}
            </div>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
