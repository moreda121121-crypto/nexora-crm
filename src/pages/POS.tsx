import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, isoDay, money } from "../api";
import { useApp } from "../App";
import { Button, EmptyState, Field, Icon, Input, Spinner, useToast } from "../ui";
import { describePrintFailure } from "../escpos";
import { directPrintSupported, printReceipt, type ReceiptLine } from "../receipt";
import { useScanner } from "../useScanner";

type Line = {
  key: string;
  product_id: string;
  code: string;
  name: string;
  name_ar: string;
  price: number;
  qty: number;
  variant: string;
  sizes: string[];
  sizeStock: Record<string, number>;
  stock: number;
};

const two = (n: number) => String(n).padStart(2, "0");
const stamp = (d = new Date()) => `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`;

const available = (line: Line) =>
  line.sizes.length ? Math.max(0, Number(line.sizeStock[line.variant] ?? 0)) : Math.max(0, Number(line.stock || 0));

export default function POS() {
  const { t, locale, currency, can, navigate, boot } = useApp();
  const toast = useToast();
  const [lines, setLines] = useState<Line[]>([]);
  const [typed, setTyped] = useState("");
  const [scanBusy, setScanBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState("");
  const [quick, setQuick] = useState<{ name: string; name_ar: string; price: string; sizes: string; sizeStock: Record<string, string>; stock: string }>({
    name: "",
    name_ar: "",
    price: "",
    sizes: "",
    sizeStock: {},
    stock: "1",
  });
  const [lastSale, setLastSale] = useState<any>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const lastScan = useRef({ code: "", at: 0 });
  const canSell = can("manage_finance");
  const canAddProducts = can("manage_products");

  const focusScan = useCallback(() => {
    window.setTimeout(() => scanRef.current?.focus(), 0);
  }, []);

  useEffect(() => {
    focusScan();
  }, [focusScan]);

  const addProduct = useCallback((product: any) => {
    const sizes: string[] = Array.isArray(product.sizes) ? product.sizes : [];
    const sizeStock: Record<string, number> = product.size_stock || {};
    // A scanned garment lands on a size that is actually on the shelf; the
    // cashier changes it from the row when the customer hands over another.
    const variant = sizes.length ? sizes.find((size) => Number(sizeStock[size] || 0) > 0) || sizes[0] : "";
    const key = `${product.id}:${variant}`;
    setLines((rows) => {
      const at = rows.findIndex((row) => row.key === key);
      if (at >= 0) {
        const next = [...rows];
        next[at] = { ...next[at], qty: next[at].qty + 1 };
        return next;
      }
      return [
        ...rows,
        {
          key,
          product_id: product.id,
          code: product.code || "",
          name: product.name || "",
          name_ar: product.name_ar || "",
          price: Number(product.price || 0),
          qty: 1,
          variant,
          sizes,
          sizeStock,
          stock: Number(product.stock || 0),
        },
      ];
    });
  }, []);

  const handleCode = useCallback(
    async (raw: string) => {
      const code = raw.trim();
      if (!code || scanBusy) return;
      const now = Date.now();
      // One physical scan must add one item: a scanner that repeats its code or
      // sends a second Enter within a moment is the same scan, not a second sale.
      if (lastScan.current.code === code && now - lastScan.current.at < 1200) return;
      lastScan.current = { code, at: now };
      setScanBusy(true);
      try {
        const res = await api.get<any>(`/api/products/lookup?code=${encodeURIComponent(code)}`);
        addProduct(res.product);
        setUnknown("");
      } catch (e: any) {
        if (e.status === 404) {
          setUnknown(code);
          toast.push(t("pos.notFound"), "error");
        } else {
          toast.push(t("error.generic"), "error");
        }
      } finally {
        setScanBusy(false);
        focusScan();
      }
    },
    [addProduct, focusScan, scanBusy, t, toast]
  );

  useScanner(handleCode);

  const setQty = (key: string, qty: number) => {
    setLines((rows) => rows.map((row) => (row.key === key ? { ...row, qty: Math.max(0, Math.trunc(qty) || 0) } : row)));
  };

  const setVariant = (key: string, variant: string) => {
    setLines((rows) =>
      rows.map((row) => {
        if (row.key !== key) return row;
        const nextKey = `${row.product_id}:${variant}`;
        const clash = rows.find((other) => other.key === nextKey);
        return { ...row, key: clash ? row.key : nextKey, variant };
      })
    );
  };

  const removeLine = (key: string) => setLines((rows) => rows.filter((row) => row.key !== key));

  const total = useMemo(() => lines.reduce((sum, row) => sum + row.qty * row.price, 0), [lines]);
  const shortLines = useMemo(() => lines.filter((row) => row.qty > available(row)), [lines]);

  const createQuickItem = async () => {
    if (!unknown) return;
    if (!quick.name.trim() && !quick.name_ar.trim()) {
      toast.push(t("products.nameRequired"), "error");
      return;
    }
    const sizes = quick.sizes.split(",").map((s) => s.trim()).filter(Boolean);
    const sizeStock: Record<string, number> = {};
    for (const size of sizes) sizeStock[size] = Math.max(0, Math.trunc(Number(quick.sizeStock[size]) || 0));
    try {
      const res = await api.post<any>("/api/products", {
        barcode: unknown,
        name: quick.name.trim() || quick.name_ar.trim(),
        name_ar: quick.name_ar.trim(),
        price: Number(quick.price || 0),
        sizes,
        size_stock: sizes.length ? sizeStock : {},
        stock: sizes.length ? undefined : Math.max(0, Math.trunc(Number(quick.stock) || 0)),
      });
      addProduct(res.product);
      toast.push(`${res.product.code} ${t("products.saved")}`);
      setUnknown("");
      setQuick({ name: "", name_ar: "", price: "", sizes: "", sizeStock: {}, stock: "1" });
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : e.code === "barcode_taken" ? t("products.barcodeTaken") : t("error.generic"), "error");
    } finally {
      focusScan();
    }
  };

  // The 80 mm receipt is drawn as pixels so Arabic shapes correctly. It carries
  // the same words in the same order as the paper sample the shop already uses.
  const receiptLines = (data: any): ReceiptLine[] => {
    const { invoice, items, totals, settings } = data;
    const cur = invoice.currency || currency;
    const out: ReceiptLine[] = [];
    out.push({ text: settings.receipt_shop || settings.receipt_title_ar || "عمر أفندي", size: 30, bold: true, align: "center" });
    out.push({ text: settings.receipt_title_en || "OMAR EFFENDI QUALITY WEAR", size: 17, align: "center", gap: 4 });
    out.push({ rule: true });
    out.push({ text: `التاريخ  ${stamp(new Date(invoice.issue_date || Date.now()))}`, size: 19, align: "left" });
    out.push({ text: `الكاشير  ${settings.receipt_cashier || "NEXORA CRM"}`, size: 19, align: "left" });
    out.push({ text: `وردية ${settings.receipt_shift || "1"}  |  بون ${invoice.number}`, size: 19, align: "left", gap: 6 });
    out.push({ rule: true });
    out.push({ text: "اسم الصنف   |   السعر   |   الكمية   |   الاجمالي", size: 17, bold: true, align: "center" });
    for (const item of items || []) {
      const name = item.description_ar || item.description;
      const size = item.variant ? ` (${item.variant})` : "";
      out.push({ text: `${name}${size}`, size: 20 });
      out.push({ text: `${money(Number(item.unit_price), cur, locale)}   ×   ${item.qty}   =   ${money(Number(item.qty) * Number(item.unit_price), cur, locale)}`, size: 18, align: "right" });
    }
    out.push({ rule: true });
    out.push({ text: `الصافي   ${money(totals.total, cur, locale)}   |   الاجمالي   ${money(totals.subtotal, cur, locale)}`, size: 20, bold: true, align: "right" });
    if (Number(totals.tax) > 0) {
      out.push({ text: `الضريبة ${invoice.tax_rate}%   ${money(totals.tax, cur, locale)}`, size: 18, align: "right" });
    }
    out.push({ text: `المدفوع   ${money(totals.total, cur, locale)}`, size: 20, align: "right" });
    out.push({ text: `المتبقي   0   |   الخصم   ${money(invoice.discount || 0, cur, locale)}`, size: 19, align: "right", gap: 6 });
    out.push({ rule: true });
    for (const row of String(settings.receipt_footer || "دروج الاول: شارع مؤسسة الزكاة امام كوبري ابروج").split("\n")) {
      if (row.trim()) out.push({ text: row.trim(), size: 17, align: "center" });
    }
    out.push({ text: settings.receipt_shop || settings.receipt_title_ar || "عمر أفندي", size: 22, bold: true, align: "center", gap: 4 });
    out.push({ text: settings.receipt_phone || "01119072247", size: 19, align: "center", gap: 6 });
    return out;
  };

  const complete = async () => {
    const rows = lines.filter((row) => row.qty > 0);
    if (!rows.length) return;
    setBusy(true);
    try {
      const created = await api.post<{ id: string; number: string }>("/api/invoices", {
        status: "paid",
        currency,
        tax_rate: Number(boot.settings.invoice_tax_rate ?? 0),
        discount: 0,
        issue_date: isoDay(new Date()),
        due_date: isoDay(new Date()),
        items: rows.map((row) => ({
          product_id: row.product_id,
          description: row.name,
          description_ar: row.name_ar,
          qty: row.qty,
          unit_price: row.price,
          variant: row.variant || null,
        })),
      });
      const data = await api.get<any>(`/api/invoices/${created.id}`);
      let printed = false;
      let printError = "";
      try {
        await printReceipt(receiptLines(data));
        printed = true;
      } catch (e: any) {
        printError = describePrintFailure(e);
      }
      setLastSale({ data, printed, printError, short: shortLines.map((row) => ({ name: row.name_ar || row.name, variant: row.variant, wanted: row.qty, had: available(row) })) });
      setLines([]);
      toast.push(printed ? t("pos.printed") : t("pos.printSkipped"), printed ? "ok" : "error");
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setBusy(false);
      focusScan();
    }
  };

  return (
    <div className="pos-page">
      <div className="page-head">
        <div>
          <h1>{t("pos.title")}</h1>
          <p>{t("pos.subtitle")}</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Button icon="invoices" onClick={() => navigate("/invoices")}>
            {t("nav.invoices")}
          </Button>
        </div>
      </div>

      <div className="card pos-scan">
        <Field label={t("pos.scan")} hint={t("pos.scanHint")}>
          <div className="search-field">
            <Icon name="store" size={16} />
            <input
              ref={scanRef}
              data-scan-box="1"
              className="input"
              inputMode="text"
              autoComplete="off"
              autoFocus
              placeholder={t("pos.scanPlaceholder")}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                const code = typed;
                setTyped("");
                handleCode(code);
              }}
            />
          </div>
        </Field>
        {!directPrintSupported() ? <div className="small muted">{t("pos.noPrinter")}</div> : null}
      </div>

      {unknown ? (
        <div className="card pos-quick">
          <strong>{t("pos.unknown")}: <code>{unknown}</code></strong>
          <p className="small muted">{t("pos.unknownHint")}</p>
          {canAddProducts ? (
            <div className="form-grid">
              <Field label={t("products.nameAr")}>
                <Input value={quick.name_ar} onChange={(e) => setQuick({ ...quick, name_ar: e.target.value })} placeholder="تيشيرت قطن" />
              </Field>
              <Field label={t("products.name")}>
                <Input value={quick.name} onChange={(e) => setQuick({ ...quick, name: e.target.value })} placeholder="Cotton t-shirt" />
              </Field>
              <Field label={t("products.price")}>
                <Input type="number" value={quick.price} onChange={(e) => setQuick({ ...quick, price: e.target.value })} />
              </Field>
              <Field label={t("products.sizes")} hint={t("products.sizesHint")}>
                <Input
                  value={quick.sizes}
                  onChange={(e) => {
                    const sizes = e.target.value.split(",").map((s) => s.trim()).filter(Boolean);
                    const sizeStock: Record<string, string> = {};
                    for (const size of sizes) sizeStock[size] = quick.sizeStock[size] ?? "1";
                    setQuick({ ...quick, sizes: e.target.value, sizeStock });
                  }}
                  placeholder="S, M, L, XL"
                />
              </Field>
              {quick.sizes.trim() ? (
                <Field label={t("products.sizeStock")} className="span-2">
                  <div className="size-stock-grid">
                    {quick.sizes.split(",").map((s) => s.trim()).filter(Boolean).map((size) => (
                      <label key={size} className="size-stock-cell">
                        <span>{size}</span>
                        <Input
                          type="number"
                          min="0"
                          value={quick.sizeStock[size] ?? ""}
                          onChange={(e) => setQuick({ ...quick, sizeStock: { ...quick.sizeStock, [size]: e.target.value } })}
                        />
                      </label>
                    ))}
                  </div>
                </Field>
              ) : (
                <Field label={t("products.stock")}>
                  <Input type="number" value={quick.stock} onChange={(e) => setQuick({ ...quick, stock: e.target.value })} />
                </Field>
              )}
              <div className="span-2 row" style={{ gap: 8 }}>
                <Button variant="primary" onClick={createQuickItem}>
                  {t("pos.quickAdd")}
                </Button>
                <Button onClick={() => { setUnknown(""); focusScan(); }}>{t("common.cancel")}</Button>
              </div>
            </div>
          ) : (
            <p className="small muted">{t("pos.needProductsPerm")}</p>
          )}
        </div>
      ) : null}

      <div className="card">
        {lines.length === 0 ? (
          <EmptyState icon="store" title={t("pos.empty")} hint={t("pos.emptyHint")} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>{t("pos.colItem")}</th>
                <th>{t("products.sizes")}</th>
                <th style={{ textAlign: "end" }}>{t("pos.colPrice")}</th>
                <th style={{ textAlign: "end" }}>{t("pos.colQty")}</th>
                <th style={{ textAlign: "end" }}>{t("pos.colTotal")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((row) => {
                const left = available(row);
                const over = row.qty > left;
                return (
                  <tr key={row.key}>
                    <td>
                      <div className="cell-name">
                        <strong>{row.name_ar || row.name}</strong>
                        <span style={{ fontFamily: "ui-monospace, monospace" }}>{row.code}</span>
                      </div>
                      {over ? <div className="pos-short">{t("pos.shortAvailable")}: {left}</div> : null}
                    </td>
                    <td>
                      {row.sizes.length ? (
                        <select className="input" value={row.variant} onChange={(e) => setVariant(row.key, e.target.value)}>
                          {row.sizes.map((size) => (
                            <option key={size} value={size}>
                              {size} · {Number(row.sizeStock[size] || 0)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="cell-muted">{t("pos.oneSize")}</span>
                      )}
                    </td>
                    <td style={{ textAlign: "end" }}>{money(row.price, currency, locale)}</td>
                    <td style={{ textAlign: "end" }}>
                      <div className="stock-cell">
                        <button className="icon-btn" aria-label={t("pos.qtyDown")} onClick={() => setQty(row.key, row.qty - 1)}>
                          −
                        </button>
                        <input
                          className="input pos-qty"
                          type="number"
                          value={row.qty}
                          onChange={(e) => setQty(row.key, Number(e.target.value))}
                        />
                        <button className="icon-btn" aria-label={t("pos.qtyUp")} onClick={() => setQty(row.key, row.qty + 1)}>
                          +
                        </button>
                      </div>
                    </td>
                    <td style={{ textAlign: "end", fontWeight: 600 }}>{money(row.qty * row.price, currency, locale)}</td>
                    <td style={{ textAlign: "end" }}>
                      <button className="icon-btn" aria-label={t("common.delete")} onClick={() => removeLine(row.key)}>
                        <Icon name="trash" size={15} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        <div className="pos-foot">
          <div className="pos-total">
            <span>{t("pos.total")}</span>
            <strong>{money(total, currency, locale)}</strong>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <Button onClick={() => { setLines([]); focusScan(); }} disabled={!lines.length || busy}>
              {t("pos.clear")}
            </Button>
            <Button variant="primary" loading={busy} disabled={!lines.length || !canSell} onClick={complete}>
              {t("pos.complete")}
            </Button>
          </div>
        </div>
        {!canSell ? <div className="small muted">{t("pos.needFinancePerm")}</div> : null}
      </div>

      {lastSale ? (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
            <strong>{t("pos.saleDone")} · {lastSale.data.invoice.number}</strong>
            <Button onClick={() => navigate(`/invoices/${lastSale.data.invoice.id}`)}>{t("pos.openInvoice")}</Button>
          </div>
          {lastSale.printed ? (
            <p className="small">{t("pos.printed")}</p>
          ) : (
            <>
              <p className="small pos-short">
                {lastSale.printError === "unsupported" ? t("print.unsupported") : lastSale.printError === "busy" ? t("print.busy") : t("print.maybe")}
              </p>
              {/* The direct job did not reach the printer, so the sale still gets a
                  receipt: the 80 mm page opens in its own window and prints from
                  there, which is the route that works while Windows holds the port. */}
              <Button
                variant="primary"
                onClick={() =>
                  window.open(`/print/invoice/${lastSale.data.invoice.id}?format=thermal&auto=1`, "_blank", "width=900,height=1000")
                }
              >
                {t("invoices.printViaPage")}
              </Button>
            </>
          )}
          {lastSale.short.length ? (
            <div className="pos-short">
              <strong>{t("pos.shortAfter")}</strong>
              <ul>
                {lastSale.short.map((row: any) => (
                  <li key={`${row.name}-${row.variant}`}>
                    {row.name} {row.variant ? `(${row.variant})` : ""}: {row.wanted} / {row.had}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {scanBusy ? <div className="pos-scanning"><Spinner /></div> : null}
    </div>
  );
}
