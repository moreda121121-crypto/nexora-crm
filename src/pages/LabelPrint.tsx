import React, { useEffect, useRef, useState } from "react";
import JsBarcode from "jsbarcode";
import { api, money } from "../api";
import type { Locale } from "../i18n";
import { translate } from "../i18n";

// Label geometry comes from the URL so one page serves every stock size:
// /print/label/<id>?w=40&h=30&copies=2&auto=1
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export default function LabelPrint({ id }: { id: string }) {
  const locale: Locale = (localStorage.getItem("nx_locale") as Locale) || "en";
  const t = (k: string) => translate(locale, k);
  const params = new URLSearchParams(window.location.search);
  const width = clamp(Number(params.get("w") || 40), 20, 108);
  const height = clamp(Number(params.get("h") || 30), 15, 150);
  const copies = clamp(Math.trunc(Number(params.get("copies") || 1)), 1, 20);
  const auto = params.get("auto") === "1";

  const [product, setProduct] = useState<any>(null);
  const [error, setError] = useState("");
  const svgRefs = useRef<(SVGSVGElement | null)[]>([]);

  useEffect(() => {
    api
      .get<any>(`/api/products/${id}`)
      .then((res) => setProduct(res.product))
      .catch(() => setError("not_found"));
  }, [id]);

  useEffect(() => {
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    if (!product) return;
    svgRefs.current.forEach((node) => {
      if (!node) return;
      try {
        JsBarcode(node, String(product.code || product.id), {
          format: "CODE128",
          displayValue: true,
          fontSize: 14,
          textMargin: 1,
          margin: 0,
          height: 46,
          width: 1.6,
          background: "#ffffff",
          lineColor: "#000000",
        });
      } catch {
        /* a code that cannot be encoded still prints as text */
      }
    });
    if (auto) {
      const timer = window.setTimeout(() => window.print(), 600);
      return () => window.clearTimeout(timer);
    }
  }, [product, auto]);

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
    .label-name { font-size: ${(2.8 * k).toFixed(2)}mm; font-weight: 700; line-height: 1.15; max-height: ${(5.6 * k).toFixed(2)}mm; overflow: hidden; }
    .label-name span { display: block; font-size: ${(2.2 * k).toFixed(2)}mm; font-weight: 500; }
    .label-barcode { width: 100%; display: flex; justify-content: center; direction: ltr; }
    .label-barcode svg { width: 100%; height: auto; max-height: ${Math.max(7, Math.round(height * 0.42))}mm; }
    .label-foot { display: flex; align-items: baseline; gap: 2mm; font-size: ${(3.6 * k).toFixed(2)}mm; font-weight: 800; letter-spacing: -0.01em; }
    .label-sizes { font-size: ${(2.1 * k).toFixed(2)}mm; letter-spacing: 0.04em; text-transform: uppercase; }
  `;

  if (error) return <div style={{ padding: 40 }}>404</div>;
  if (!product) return <div style={{ padding: 40 }}>{t("common.loading")}</div>;

  const name = locale === "ar" && product.name_ar ? product.name_ar : product.name;
  const secondName = locale === "ar" ? product.name : product.name_ar;
  const sizes = (product.sizes || []).join(" · ");

  return (
    <>
      <style>{css}</style>
      <div className="no-print" style={{ padding: "10px 14px", display: "flex", gap: 10, alignItems: "center" }}>
        <button className="btn btn-primary btn-sm" onClick={() => window.print()}>
          {t("label.print")}
        </button>
        <span className="small muted">
          {width}×{height} mm · {copies} {t("label.copies")}
        </span>
        <button className="btn btn-secondary btn-sm" onClick={() => window.close()}>
          {t("common.close")}
        </button>
      </div>
      <div className="label-sheet">
        {Array.from({ length: copies }).map((_, index) => (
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
        ))}
      </div>
    </>
  );
}
