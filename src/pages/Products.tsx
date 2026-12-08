import React, { useEffect, useMemo, useState } from "react";
import { api, money, num } from "../api";
import { useApp } from "../App";
import { Button, EmptyState, Field, Icon, Input, Modal, Pill, Select, Spinner, Textarea, useToast } from "../ui";
import { buildLabelEscPos, printViaSerial, printViaUsb, serialPrintSupported, usbPrintSupported } from "../escpos";

type Photo = string;
type Form = {
  id: string;
  code: string;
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
  colours: string;
  photos: Photo[];
  active: boolean;
};

const blankForm = (code = ""): Form => ({
  id: "",
  code,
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
  colours: "",
  photos: [],
  active: true,
});

const toForm = (p: any): Form => ({
  id: p.id,
  code: p.code || "",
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
  const [filter, setFilter] = useState<"" | "low" | "active">("");
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyPhoto, setBusyPhoto] = useState(false);
  const [labelFor, setLabelFor] = useState<any>(null);
  const [labelCopies, setLabelCopies] = useState("1");
  const [labelSize, setLabelSize] = useState(() => localStorage.getItem("nx_label_size_v2") || "80x50");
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
      const body = {
        code: form.code.trim() || undefined,
        name: form.name,
        name_ar: form.name_ar,
        category: form.category,
        description: form.description,
        description_ar: form.description_ar,
        price: Number(form.price || 0),
        cost: Number(form.cost || 0),
        stock: Number(form.stock || 0),
        low_stock: Number(form.low_stock || 0),
        sizes: splitList(form.sizes),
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
      toast.push(e.status === 403 ? t("error.forbidden") : e.code === "code_taken" ? t("products.codeTaken") : t("error.generic"), "error");
    } finally {
      setSaving(false);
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

  const [labelW, labelH] = labelSize.split("x").map(Number);

  const openLabel = (product: any) => {
    setLabelFor(product);
    setLabelCopies("1");
  };

  const printInBrowser = () => {
    if (!labelFor) return;
    localStorage.setItem("nx_label_size_v2", labelSize);
    const copies = Math.max(1, Math.min(20, Number(labelCopies) || 1));
    window.open(`/print/label/${labelFor.id}?w=${labelW}&h=${labelH}&copies=${copies}&auto=1`, "_blank", "width=560,height=460");
    setLabelFor(null);
  };

  const printDirect = async () => {
    if (!labelFor) return;
    setPrinting(true);
    try {
      const bytes = buildLabelEscPos({
        code: labelFor.code,
        name: label(labelFor),
        price: String(Math.round(Number(labelFor.price) || 0)),
        currency: labelFor.currency || currency,
        sizes: (labelFor.sizes || []).join(" "),
        copies: Math.max(1, Math.min(20, Number(labelCopies) || 1)),
      });
      if (usbPrintSupported()) await printViaUsb(bytes);
      else if (serialPrintSupported()) await printViaSerial(bytes);
      else throw new Error("no_transport");
      toast.push(t("label.sent"));
      setLabelFor(null);
    } catch (e: any) {
      const message = String(e?.message || "");
      toast.push(message === "no_transport" ? t("label.noTransport") : message === "no_printer_interface" ? t("label.noPrinter") : t("label.usbFailed"), "error");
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
            <Field label={t("products.category")}>
              <Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Shirts" />
            </Field>
            <Field label={t("products.price")}>
              <Input type="number" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
            </Field>
            <Field label={t("products.cost")}>
              <Input type="number" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />
            </Field>
            <Field label={t("products.stock")}>
              <Input type="number" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} />
            </Field>
            <Field label={t("products.lowStock")}>
              <Input type="number" value={form.low_stock} onChange={(e) => setForm({ ...form, low_stock: e.target.value })} />
            </Field>
            <Field label={t("products.sizes")} hint={t("products.sizesHint")}>
              <Input value={form.sizes} onChange={(e) => setForm({ ...form, sizes: e.target.value })} placeholder="S, M, L, XL" />
            </Field>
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
          <Field label={t("label.size")} hint={t("label.sizeHint")}>
            <Select
              value={labelSize}
              onChange={(e) => {
                setLabelSize(e.target.value);
                localStorage.setItem("nx_label_size_v2", e.target.value);
              }}
              options={[
                { value: "80x50", label: t("label.size80x50") },
                { value: "70x40", label: t("label.size70x40") },
                { value: "40x30", label: t("label.size40x30") },
                { value: "50x30", label: t("label.size50x30") },
              ]}
            />
          </Field>
          <Field label={t("label.copiesLabel")}>
            <Input type="number" min="1" max="20" value={labelCopies} onChange={(e) => setLabelCopies(e.target.value)} />
          </Field>
          <div className="span-2 small muted">{t("label.hint")}</div>
        </div>
      </Modal>
    </>
  );
}
