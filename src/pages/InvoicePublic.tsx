import React, { useEffect, useState } from "react";
import { Button, Icon, Logo, Spinner } from "../ui";
import { downloadInvoicePdf } from "../pdf";

const COPY = {
  en: {
    invoice: "Invoice",
    billedTo: "Billed to",
    issued: "Issued",
    due: "Due",
    description: "Description",
    qty: "Qty",
    unit: "Unit price",
    amount: "Amount",
    subtotal: "Subtotal",
    discount: "Discount",
    tax: "Tax",
    total: "Total",
    notes: "Notes",
    download: "Download PDF",
    print: "Print",
    paid: "Paid",
    sent: "Sent",
    draft: "Draft",
    status: "Status",
    notFound: "This invoice link is not valid or has been removed.",
    currency: "Currency",
  },
  ar: {
    invoice: "فاتورة",
    billedTo: "فاتورة إلى",
    issued: "تاريخ الإصدار",
    due: "تاريخ الاستحقاق",
    description: "البيان",
    qty: "الكمية",
    unit: "سعر الوحدة",
    amount: "الإجمالي",
    subtotal: "المجموع",
    discount: "خصم",
    tax: "ضريبة",
    total: "الإجمالي المستحق",
    notes: "ملاحظات",
    download: "تحميل PDF",
    print: "طباعة",
    paid: "مدفوعة",
    sent: "مُرسلة",
    draft: "مسودة",
    status: "الحالة",
    notFound: "رابط الفاتورة غير صحيح أو تم حذفه.",
    currency: "العملة",
  },
};

const dateLabel = (value: string | null | undefined) => {
  if (!value) return "—";
  const d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

export default function InvoicePublic({ token }: { token: string }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [locale, setLocale] = useState<"en" | "ar">(() => (localStorage.getItem("nexora_locale") === "ar" ? "ar" : "en"));
  const c = COPY[locale];
  const rtl = locale === "ar";

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/public/invoice/${token}`);
        if (!res.ok) throw new Error("not_found");
        const payload = await res.json();
        if (alive) setData(payload);
      } catch {
        if (alive) setError("not_found");
      }
    })();
    return () => {
      alive = false;
    };
  }, [token]);

  if (error) {
    return (
      <div className="public-shell" dir={rtl ? "rtl" : "ltr"}>
        <div className="public-card">
          <Icon name="alert" size={22} />
          <h2 style={{ margin: "10px 0 4px" }}>{c.notFound}</h2>
        </div>
      </div>
    );
  }
  if (!data) return <Spinner label="Loading invoice" />;

  const { invoice, items, totals, settings } = data;
  const currency = invoice.currency || settings.currency || "EGP";
  const money = (n: number) => `${currency} ${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const statusTone = invoice.status === "paid" ? "ok" : invoice.status === "sent" ? "info" : "soft";

  return (
    <div className="public-shell" dir={rtl ? "rtl" : "ltr"}>
      <div className="public-top">
        <div className="row" style={{ gap: 10 }}>
          <Logo size={30} />
          <div>
            <div style={{ fontWeight: 700, letterSpacing: "-0.01em" }}>{settings.workspace_name}</div>
            <div className="small muted">{settings.workspace_name} · {c.invoice}</div>
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="seg" onClick={() => setLocale(locale === "en" ? "ar" : "en")}>
            {locale === "en" ? "العربية" : "EN"}
          </button>
          <Button icon="printer" onClick={() => window.print()}>
            {c.print}
          </Button>
          <Button
            variant="primary"
            icon="download"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await downloadInvoicePdf({ invoice, items, totals, settings });
              } finally {
                setBusy(false);
              }
            }}
          >
            {c.download}
          </Button>
        </div>
      </div>

      <div className="public-card invoice-sheet">
        <div className="spread" style={{ alignItems: "flex-start" }}>
          <div>
            <div className="eyebrow">{c.invoice}</div>
            <h1 style={{ fontSize: 26, margin: "2px 0 0", letterSpacing: "-0.02em" }}>{invoice.number}</h1>
            <div style={{ marginTop: 8 }}>
              <span className={`pill pill-${statusTone}`}>{c[invoice.status as "paid" | "sent" | "draft"] || invoice.status}</span>
            </div>
          </div>
          <div style={{ textAlign: rtl ? "left" : "right" }}>
            <div className="small muted">{c.billedTo}</div>
            <div style={{ fontWeight: 600, marginTop: 2 }}>{invoice.contact_name || invoice.company_name || "—"}</div>
            {invoice.contact_email ? <div className="small muted">{invoice.contact_email}</div> : null}
            {invoice.contact_phone ? (
              <div className="small muted" dir="ltr">
                {invoice.contact_phone}
              </div>
            ) : null}
            {invoice.company_name && invoice.contact_name ? <div className="small muted">{invoice.company_name}</div> : null}
          </div>
        </div>

        <div className="invoice-meta">
          <div>
            <span className="small muted">{c.issued}</span>
            <div>{dateLabel(invoice.issue_date)}</div>
          </div>
          <div>
            <span className="small muted">{c.due}</span>
            <div>{dateLabel(invoice.due_date)}</div>
          </div>
          <div>
            <span className="small muted">{c.currency}</span>
            <div>{currency}</div>
          </div>
        </div>

        <table className="invoice-table">
          <thead>
            <tr>
              <th>{c.description}</th>
              <th style={{ textAlign: rtl ? "left" : "right", width: 60 }}>{c.qty}</th>
              <th style={{ textAlign: rtl ? "left" : "right", width: 120 }}>{c.unit}</th>
              <th style={{ textAlign: rtl ? "left" : "right", width: 130 }}>{c.amount}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it: any) => (
              <tr key={it.id}>
                <td>
                  {rtl && it.description_ar ? it.description_ar : it.description}
                  {it.variant ? <span style={{ color: "#6b6480" }}> · {it.variant}</span> : null}
                </td>
                <td style={{ textAlign: rtl ? "left" : "right" }}>{Number(it.qty || 0)}</td>
                <td style={{ textAlign: rtl ? "left" : "right" }}>{money(it.unit_price)}</td>
                <td style={{ textAlign: rtl ? "left" : "right", fontWeight: 600 }}>{money(Number(it.qty || 0) * Number(it.unit_price || 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="invoice-totals">
          <div className="spread">
            <span>{c.subtotal}</span>
            <span>{money(totals.subtotal)}</span>
          </div>
          {Number(invoice.discount || 0) ? (
            <div className="spread">
              <span>{c.discount}</span>
              <span>-{money(invoice.discount)}</span>
            </div>
          ) : null}
          <div className="spread">
            <span>
              {c.tax} ({Number(invoice.tax_rate || 0)}%)
            </span>
            <span>{money(totals.tax)}</span>
          </div>
          <div className="spread invoice-grand">
            <span>{c.total}</span>
            <span>{money(totals.total)}</span>
          </div>
        </div>

        {invoice.notes ? (
          <div style={{ marginTop: 26 }}>
            <div className="eyebrow">{c.notes}</div>
            <p className="small" style={{ color: "var(--muted)", whiteSpace: "pre-wrap", marginTop: 4 }}>
              {invoice.notes}
            </p>
          </div>
        ) : null}
      </div>

      <p className="small muted" style={{ textAlign: "center", marginTop: 18 }}>
        {settings.workspace_name} · {invoice.number}
      </p>
    </div>
  );
}
