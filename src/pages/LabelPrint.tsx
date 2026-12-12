import React, { useEffect, useMemo, useRef, useState } from "react";
import JsBarcode from "jsbarcode";
import { api, money } from "../api";
import type { Locale } from "../i18n";
import { translate } from "../i18n";

// Label geometry comes from the URL so one page serves every stock size:
// /print/label/<id>?w=40&h=30&copies=2&auto=1
// The whole catalogue at once is the same page with "all" where the id goes:
// /print/labels?w=50&h=30&from=00101&to=00200 - one label per product, in
// catalogue order, with the sticker size and the code range set on the sheet
// itself so nobody has to open a product first to change either.
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// The sizes that are worth offering, in the order a shopkeeper thinks of them.
const SIZES: { key: string; w: number; h: number }[] = [
  { key: "50x30", w: 50, h: 30 },
  { key: "60x40", w: 60, h: 40 },
  { key: "40x30", w: 40, h: 30 },
  { key: "70x40", w: 70, h: 40 },
  { key: "80x50", w: 80, h: 50 },
];

// Codes are usually zero-padded digits, so compare them as numbers when both
// sides are numbers and as text when they are not.
const asNumber = (value: string) => (/^\d+$/.test(value) ? Number(value) : NaN);

export default function LabelPrint({ id }: { id: string }) {
  const locale: Locale = (localStorage.getItem("nx_locale") as Locale) || "en";
  const t = (k: string) => translate(locale, k);
  const params = new URLSearchParams(window.location.search);
  const copies = clamp(Math.trunc(Number(params.get("copies") || 1)), 1, 20);
  const auto = params.get("auto") === "1";

  // The sticker size is a control on this sheet, not a number buried in a link.
  const [width, setWidth] = useState(() => clamp(Number(params.get("w") || 50), 20, 108));
  const [height, setHeight] = useState(() => clamp(Number(params.get("h") || 30), 15, 150));
  const [fromCode, setFromCode] = useState(() => params.get("from") || "");
  const [toCode, setToCode] = useState(() => params.get("to") || "");

  // One product, or every product when the route asks for the catalogue.
  const [items, setItems] = useState<any[]>([]);
  const [error, setError] = useState("");
  const svgRefs = useRef<(SVGSVGElement | null)[]>([]);
  const printedOnce = useRef(false);
  const all = id === "all";

  useEffect(() => {
    if (all) {
      api
        .get<any>("/api/products")
        .then((res) => setItems(res.rows || res.products || []))
        .catch(() => setError("not_found"));
      return;
    }
    api
      .get<any>(`/api/products/${id}`)
      .then((res) => setItems([res.product]))
      .catch(() => setError("not_found"));
  }, [id, all]);

  useEffect(() => {
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = locale;
  }, [locale]);

  // A range narrows the sheet to the codes between the two typed values, so a
  // shopkeeper can print one shelf without printing the whole catalogue.
  const shown = useMemo(() => {
    const from = fromCode.trim().toUpperCase();
    const to = toCode.trim().toUpperCase();
    if (!from && !to) return items;
    return items.filter((product) => {
      const code = String(product.code || product.id).trim().toUpperCase();
      const cn = asNumber(code);
      const fn = asNumber(from);
      const tn = asNumber(to);
      if (!Number.isNaN(cn) && (from === "" || !Number.isNaN(fn)) && (to === "" || !Number.isNaN(tn))) {
        if (from && cn < fn) return false;
        if (to && cn > tn) return false;
        return true;
      }
      if (from && code < from) return false;
      if (to && code > to) return false;
      return true;
    });
  }, [items, fromCode, toCode]);

  useEffect(() => {
    if (!shown.length) return;
    // A 203 DPI head needs about three dots per module and ten modules of quiet
    // zone on each side, so the module width is measured against the sticker
    // rather than fixed: the same code has to scan on 40 mm and on 80 mm.
    const padMm = 1.4 * (height / 30);
    const availMm = Math.max(10, width - padMm * 2);
    const barMm = Math.max(6, Math.min(height * 0.42, height - 12));
    svgRefs.current.forEach((node, index) => {
      if (!node) return;
      const owner = shown[Math.floor(index / copies)];
      if (!owner) return;
      const code = String(owner.code || owner.id);
      let modules = 100;
      try {
        JsBarcode(node, code, { format: "CODE128", displayValue: false, margin: 0, width: 1, height: 10 });
        modules = Math.max(1, Math.round(node.getBBox().width));
      } catch {
        /* measure failed; fall through with the estimate */
      }
      const moduleMm = availMm / (modules + 20);
      const modulePx = Math.max(0.6, moduleMm * (96 / 25.4));
      try {
        JsBarcode(node, code, {
          format: "CODE128",
          displayValue: true,
          fontSize: Math.max(7, Math.round(modulePx * 10)),
          textMargin: 0,
          margin: 10 * modulePx,
          height: Math.round(barMm * (96 / 25.4)),
          width: modulePx,
          background: "#ffffff",
          lineColor: "#000000",
        });
      } catch {
        /* a code that cannot be encoded still prints as text */
      }
    });
    // Print once when the sheet was opened to print, not again every time the
    // size or the range changes on screen.
    if (auto && !printedOnce.current) {
      printedOnce.current = true;
      const timer = window.setTimeout(() => window.print(), 700);
      return () => window.clearTimeout(timer);
    }
  }, [shown, auto, copies, width, height]);

  // Type scales with the label so a 70 x 40 mm sticker does not look empty.
  const k = height / 30;
  const css = `
    @page { size: ${width}mm ${height}mm; margin: 0; }
    @media print {
      .no-print { display: none !important; }
      html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; }
      .label-sheet { padding: 0 !important; gap: 0 !important; }
    }
    .label-sheet { display: flex; flex-wrap: wrap; gap: 8mm; padding: 8mm; background: #f4f2f8; justify-content: center; }
    .label {
      width: ${width}mm; height: ${height}mm; box-sizing: border-box; padding: ${(1.4 * k).toFixed(2)}mm;
      background: #fff; color: #000; display: flex; flex-direction: column; align-items: center;
      justify-content: space-between; overflow: hidden; page-break-after: always; break-after: page;
      font-family: "Helvetica Neue", Arial, sans-serif; text-align: center;
      border: 1px solid #ddd;
    }
    .label:last-child { page-break-after: auto; break-after: auto; }
    .label-name { font-size: ${(2.8 * k).toFixed(2)}mm; font-weight: 700; line-height: 1.15; max-height: ${(6.4 * k).toFixed(2)}mm; overflow: hidden; }
    .label-name span { display: block; font-size: ${(2.2 * k).toFixed(2)}mm; font-weight: 500; }
    .label-barcode { width: 100%; display: flex; justify-content: center; direction: ltr; }
    .label-barcode svg { max-width: 100%; height: auto; max-height: ${Math.max(7, Math.round(height * 0.42))}mm; }
    .label-foot { flex: 0 0 auto; display: flex; align-items: baseline; gap: 2mm; font-size: ${(3.6 * k).toFixed(2)}mm; font-weight: 800; letter-spacing: -0.01em; }
    .label-sizes { font-size: ${(2.1 * k).toFixed(2)}mm; letter-spacing: 0.04em; text-transform: uppercase; }
    .label-bar { padding: 10px 14px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; background: #fff; border-bottom: 1px solid #e6e2ee; }
    .label-bar input, .label-bar select { font: inherit; padding: 6px 8px; border: 1px solid #cfc8dd; border-radius: 8px; }
    .label-bar input[type="text"] { width: 92px; direction: ltr; }
  `;

  if (error) return <div style={{ padding: 40 }}>404</div>;
  if (!items.length) return <div style={{ padding: 40 }}>{t("common.loading")}</div>;

  const presetKey = `${width}x${height}`;

  return (
    <>
      <style>{css}</style>
      <div className="no-print label-bar">
        <button className="btn btn-primary btn-sm" onClick={() => window.print()}>
          {t("label.print")}
        </button>
        {all ? (
          <>
            <label className="small">
              {t("label.size")}{" "}
              <select
                value={SIZES.some((size) => size.key === presetKey) ? presetKey : "custom"}
                onChange={(event) => {
                  const chosen = SIZES.find((size) => size.key === event.target.value);
                  if (!chosen) return;
                  setWidth(chosen.w);
                  setHeight(chosen.h);
                }}
              >
                {SIZES.map((size) => (
                  <option key={size.key} value={size.key}>
                    {size.w}×{size.h} mm
                  </option>
                ))}
                <option value="custom">{t("label.custom")}</option>
              </select>
            </label>
            <label className="small">
              {t("label.width")}{" "}
              <input
                type="number"
                min={20}
                max={108}
                value={width}
                onChange={(event) => setWidth(clamp(Number(event.target.value) || 50, 20, 108))}
                style={{ width: 74 }}
              />
            </label>
            <label className="small">
              {t("label.height")}{" "}
              <input
                type="number"
                min={15}
                max={150}
                value={height}
                onChange={(event) => setHeight(clamp(Number(event.target.value) || 30, 15, 150))}
                style={{ width: 74 }}
              />
            </label>
            <label className="small">
              {t("label.fromCode")}{" "}
              <input type="text" value={fromCode} onChange={(event) => setFromCode(event.target.value)} placeholder="00101" />
            </label>
            <label className="small">
              {t("label.toCode")}{" "}
              <input type="text" value={toCode} onChange={(event) => setToCode(event.target.value)} placeholder="00200" />
            </label>
            {fromCode || toCode ? (
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setFromCode("");
                  setToCode("");
                }}
              >
                {t("label.allCodes")}
              </button>
            ) : null}
            <span className="small muted">
              {width}×{height} mm · {shown.length}/{items.length}
            </span>
          </>
        ) : (
          <span className="small muted">
            {width}×{height} mm · {copies} {t("label.copies")}
          </span>
        )}
        <button className="btn btn-secondary btn-sm" onClick={() => window.close()}>
          {t("common.close")}
        </button>
      </div>
      {shown.length === 0 ? (
        <div style={{ padding: 40 }}>{t("label.rangeEmpty")}</div>
      ) : (
        <div className="label-sheet">
          {shown.flatMap((product, productIndex) =>
            Array.from({ length: copies }).map((_, copyIndex) => {
              const index = productIndex * copies + copyIndex;
              const name = locale === "ar" && product.name_ar ? product.name_ar : product.name;
              const secondName = locale === "ar" ? product.name : product.name_ar;
              const sizes = (product.sizes || []).join(" · ");
              return (
                <div className="label" key={index}>
                  <div className="label-name">
                    {name}
                    {secondName ? <span>{secondName}</span> : null}
                  </div>
                  <div className="label-barcode">
                    <svg
                      ref={(node) => {
                        svgRefs.current[index] = node;
                      }}
                    />
                  </div>
                  <div className="label-foot">
                    <span>{money(product.price, product.currency || "EGP", locale)}</span>
                  </div>
                  {sizes ? <div className="label-sizes">{sizes}</div> : null}
                </div>
              );
            })
          )}
        </div>
      )}
    </>
  );
}
