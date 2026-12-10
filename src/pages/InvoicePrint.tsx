import React, { useEffect, useState } from "react";
import { api, fmtDate, money } from "../api";
import type { Locale } from "../i18n";
import { translate } from "../i18n";

const A4_CSS = `
@page { size: A4; margin: 14mm 14mm 16mm; }
`;

const THERMAL_CSS = `
@page { size: 80mm auto; margin: 4mm 4mm; }
`;

export default function InvoicePrint({ id }: { id: string }) {
  const locale: Locale = (localStorage.getItem("nx_locale") as Locale) || "en";
  const t = (k: string) => translate(locale, k);
  const params = new URLSearchParams(window.location.search);
  const [format, setFormat] = useState<"a4" | "thermal">((params.get("format") as any) || "a4");
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get<any>(`/api/invoices/${id}`)
      .then((d) => {
        setData(d);
        if (params.get("auto") === "1") {
          setTimeout(() => window.print(), 650);
        }
      })
      .catch(() => setError("not found"));
  }, [id]);

  useEffect(() => {
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = locale;
  }, [locale]);

  if (error) return <div style={{ padding: 40 }}>404</div>;
  if (!data) return <div style={{ padding: 40 }}>{t("common.loading")}</div>;

  const { invoice, items, totals, settings } = data;
  const cur = invoice.currency;

  const totalQty = items.reduce((s: number, i: any) => s + Number(i.qty), 0);

  const go = (fmt: "a4" | "thermal") => {
    setFormat(fmt);
    window.setTimeout(() => window.print(), 200);
  };

  return (
    <>
      <style>{`${format === "a4" ? A4_CSS : THERMAL_CSS}
        @media print {
          .no-print { display: none !important; }
          body { background: #fff !important; margin: 0; }
          .sheet { box-shadow: none !important; border: 0 !important; margin: 0 !important; padding: 0 !important; }
          .print-stage { padding: 0 !important; }
        }
        body { background: #f1eff7; }
        .print-toolbar { position: sticky; top: 0; z-index: 5; }
        .sheet { background: #fff; }
        .a4 .sheet { width: 210mm; min-height: 297mm; padding: 0; }
        .thermal .sheet { width: 80mm; padding: 0; font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 10.5px; }
      `}</style>

      <div className={`print-page ${format}`}>
        <div className="print-toolbar no-print">
          <button className="btn btn-secondary btn-sm" onClick={() => window.close()}>
            ← {t("common.close")}
          </button>
          <div style={{ marginInlineStart: "auto", display: "flex", gap: 8 }}>
            <button className={`btn btn-sm ${format === "a4" ? "btn-primary" : "btn-secondary"}`} onClick={() => go("a4")}>
              {t("invoices.printA4")}
            </button>
            <button className={`btn btn-sm ${format === "thermal" ? "btn-primary" : "btn-secondary"}`} onClick={() => go("thermal")}>
              {t("invoices.printThermal")}
            </button>
          </div>
        </div>

        <div className="print-stage">
          {format === "a4" ? (
            <div className="sheet a4-sheet">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", paddingBottom: 18, borderBottom: "2px solid #151220" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <svg width="34" height="34" viewBox="0 0 64 64">
                      <defs>
                        <linearGradient id="pg" x1="0" y1="0" x2="1" y2="1">
                          <stop offset="0" stopColor="#9B6BFF" />
                          <stop offset="1" stopColor="#4C1D95" />
                        </linearGradient>
                      </defs>
                      <rect width="64" height="64" rx="16" fill="url(#pg)" />
                      <path d="M20 45V19h5.6l13 16.4V19H44v26h-5.6L25.4 28.6V45z" fill="#fff" />
                    </svg>
                    <div>
                      <div style={{ fontSize: 15, letterSpacing: "0.22em", fontWeight: 700 }}>NEXORA</div>
                      <div style={{ fontSize: 9.5, color: "#6f6880", letterSpacing: "0.04em" }}>NEXORA · شريكك التقني</div>
                    </div>
                  </div>
                  <div style={{ marginTop: 12, fontSize: 10, color: "#6f6880", lineHeight: 1.7 }}>
                    {settings.workspace_name}
                    <br />
                    Cairo, Egypt
                    <br />
                    <span dir="ltr">{settings.storefront_whatsapp}</span>
                  </div>
                </div>
                <div style={{ textAlign: "end" }}>
                  <div style={{ fontSize: 9, letterSpacing: "0.14em", textTransform: "uppercase", color: "#918ba1" }}>
                    {t("invoices.number")}
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 700, marginTop: 2 }}>{invoice.number}</div>
                  <div style={{ fontSize: 10, color: "#6f6880", marginTop: 8, lineHeight: 1.7 }}>
                    {t("invoices.issueDate")}: {fmtDate(invoice.issue_date, locale)}
                    <br />
                    {t("invoices.dueDate")}: {fmtDate(invoice.due_date, locale)}
                    <br />
                    {t("invoices.status")}: {t(`invoices.${invoice.status}`)}
                  </div>
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24, margin: "22px 0" }}>
                <div>
                  <div style={{ fontSize: 8.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "#918ba1", marginBottom: 6 }}>
                    {t("invoices.billTo")}
                  </div>
                  <div style={{ fontSize: 11.5, lineHeight: 1.75 }}>
                    <strong>{invoice.contact_name}</strong>
                    <br />
                    {invoice.company_name || ""}
                    {invoice.company_name ? <br /> : null}
                    {invoice.contact_email}
                    <br />
                    <span dir="ltr">{invoice.contact_phone}</span>
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 8.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "#918ba1", marginBottom: 6 }}>
                    {t("invoices.invoiceFor")}
                  </div>
                  <div style={{ fontSize: 11.5, lineHeight: 1.75 }}>{invoice.deal_title || settings.workspace_name}</div>
                </div>
              </div>

              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                <thead>
                  <tr>
                    {[t("invoices.description"), t("invoices.qty"), t("invoices.price"), t("common.amount")].map((h, i) => (
                      <th
                        key={h}
                        style={{
                          textAlign: i === 0 ? "start" : "end",
                          fontSize: 8.5,
                          letterSpacing: "0.1em",
                          textTransform: "uppercase",
                          color: "#918ba1",
                          padding: "8px 0",
                          borderBottom: "1px solid #ded8ea",
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((it: any) => (
                    <tr key={it.id}>
                      <td style={{ padding: "10px 0", borderBottom: "1px solid #ece9f2" }}>
                        {locale === "ar" && it.description_ar ? it.description_ar : it.description}
                        {it.variant ? <span style={{ color: "#6b6480" }}> · {it.variant}</span> : null}
                      </td>
                      <td style={{ textAlign: "end", borderBottom: "1px solid #ece9f2" }}>{it.qty}</td>
                      <td style={{ textAlign: "end", borderBottom: "1px solid #ece9f2" }}>{money(it.unit_price, cur, locale)}</td>
                      <td style={{ textAlign: "end", borderBottom: "1px solid #ece9f2", fontWeight: 600 }}>
                        {money(it.qty * it.unit_price, cur, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
                <div style={{ width: 260, fontSize: 11, display: "flex", flexDirection: "column", gap: 6 }}>
                  <Row label={t("common.subtotal")} value={money(totals.subtotal, cur, locale)} />
                  {Number(invoice.discount) > 0 ? (
                    <Row label={t("common.discount")} value={`-${money(invoice.discount, cur, locale)}`} />
                  ) : null}
                  <Row label={`${t("common.tax")} (${invoice.tax_rate}%)`} value={money(totals.tax, cur, locale)} />
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      borderTop: "1.5px solid #151220",
                      paddingTop: 8,
                      marginTop: 2,
                      fontSize: 14,
                      fontWeight: 700,
                    }}
                  >
                    <span>{t("common.total")}</span>
                    <span>{money(totals.total, cur, locale)}</span>
                  </div>
                </div>
              </div>

              {invoice.notes ? (
                <div style={{ marginTop: 26, borderTop: "1px solid #ece9f2", paddingTop: 12 }}>
                  <div style={{ fontSize: 8.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "#918ba1", marginBottom: 5 }}>
                    {t("invoices.notes")}
                  </div>
                  <div style={{ fontSize: 10.5, color: "#3a3448", lineHeight: 1.7 }}>{invoice.notes}</div>
                </div>
              ) : null}

              <div style={{ marginTop: 30, fontSize: 9.5, color: "#918ba1", textAlign: "center" }}>{t("invoices.thanks")}</div>
            </div>
          ) : (
            <div className="sheet thermal-sheet">
              <div style={{ textAlign: "center", paddingBottom: 8, borderBottom: "1px dashed #151220" }}>
                <div style={{ fontSize: 13, letterSpacing: "0.2em", fontWeight: 700 }}>NEXORA</div>
                <div style={{ fontSize: 8.5, color: "#555" }}>{settings.workspace_name}</div>
                <div style={{ fontSize: 8.5, color: "#555" }}>
                  Cairo, Egypt · <span dir="ltr">{settings.storefront_whatsapp}</span>
                </div>
              </div>
              <div style={{ padding: "6px 0", borderBottom: "1px dashed #151220", fontSize: 9.5, lineHeight: 1.6 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>{invoice.number}</span>
                  <span>{fmtDate(invoice.issue_date, locale, { day: "2-digit", month: "2-digit", year: "numeric" })}</span>
                </div>
                <div>{invoice.contact_name}</div>
                {invoice.company_name ? <div>{invoice.company_name}</div> : null}
              </div>
              <div style={{ padding: "6px 0", borderBottom: "1px dashed #151220" }}>
                {items.map((it: any) => (
                  <div key={it.id} style={{ marginBottom: 4 }}>
                    <div style={{ lineHeight: 1.35 }}>
                      {locale === "ar" && it.description_ar ? it.description_ar : it.description}
                      {it.variant ? ` · ${it.variant}` : ""}
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9 }}>
                      <span>
                        {it.qty} × {money(it.unit_price, cur, locale)}
                      </span>
                      <span>{money(it.qty * it.unit_price, cur, locale)}</span>
                    </div>
                  </div>
                ))}
              </div>
              <div style={{ padding: "6px 0", fontSize: 9.5 }}>
                <Line label={t("common.subtotal")} value={money(totals.subtotal, cur, locale)} />
                {Number(invoice.discount) > 0 ? <Line label={t("common.discount")} value={`-${money(invoice.discount, cur, locale)}`} /> : null}
                <Line label={`${t("common.tax")} ${invoice.tax_rate}%`} value={money(totals.tax, cur, locale)} />
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontWeight: 700, marginTop: 5, borderTop: "1px dashed #151220", paddingTop: 5 }}>
                  <span>{t("common.total")}</span>
                  <span>{money(totals.total, cur, locale)}</span>
                </div>
                <div style={{ marginTop: 4, fontSize: 8.5, color: "#555" }}>
                  {totalQty} {t("storefront.items")}
                </div>
              </div>
              <div style={{ textAlign: "center", paddingTop: 8, borderTop: "1px dashed #151220", fontSize: 8.5, color: "#555" }}>
                {t("invoices.thanks")}
                <br />
                NEXORA · CRM
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", color: "#3a3448" }}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between" }}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
