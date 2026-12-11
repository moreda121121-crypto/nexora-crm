import React, { useEffect, useState } from "react";
import { api, money } from "../api";

// تقرير الوردية: the paper a person hands over when they close the drawer.
// One document, two widths - the 80mm roll the shop prints on and A4 for a
// file - and the same numbers in the Excel sheet the drawer page downloads.
const METHODS = ["cash", "vodafone", "instapay"];
const METHOD_AR: Record<string, string> = { cash: "كاش", vodafone: "فودافون كاش", instapay: "إنستاباي" };

const fmt = (iso?: string) => {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
      timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return String(iso).slice(0, 16).replace("T", " ");
  }
};

export default function ShiftPrint() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const params = new URLSearchParams(window.location.search);
  const format = params.get("format") === "a4" ? "a4" : "thermal";
  const autoPrint = params.get("print") === "1";
  const id = window.location.pathname.split("/print/shift/")[1]?.split("?")[0] || "";

  useEffect(() => {
    (async () => {
      try {
        setData(await api.get<any>(`/api/drawers/${id}/report`));
      } catch (e: any) {
        setError(e?.code || "error");
      }
    })();
  }, [id]);

  useEffect(() => {
    if (data && autoPrint) {
      const timer = setTimeout(() => window.print(), 400);
      return () => clearTimeout(timer);
    }
  }, [data, autoPrint]);

  useEffect(() => {
    document.body.classList.add(format === "a4" ? "print-a4" : "print-thermal");
    return () => document.body.classList.remove("print-a4", "print-thermal");
  }, [format]);

  if (error) return <div style={{ padding: 24 }}>{error}</div>;
  if (!data) return <div style={{ padding: 24 }}>...</div>;

  const d = data.drawer;
  const expected = data.expected || {};
  const counted = data.counted || {};
  const withdrawals = (data.moves || []).filter((m: any) => Number(m.direction) < 0);
  const net = METHODS.reduce((s, m) => s + Number(data.totals?.[m] || 0), 0);
  const diffTotal = METHODS.reduce((s, m) => s + (Number(counted[m] || 0) - Number(expected[m] || 0)), 0);

  return (
    <div className="shift-doc">
      <div className="shift-head">
        <div className="shift-brand">NEXORA</div>
        <div className="shift-title">تقرير وردية رقم {d.shift_no || 1}</div>
        <div className="shift-sub">{d.closed_at ? `مقفولة ${fmt(d.closed_at)}` : `مفتوحة ${fmt(d.opened_at)}`}</div>
      </div>

      <table className="shift-meta">
        <tbody>
          <tr><td>فتحها</td><td>{d.opened_by_name || ""}</td><td>{fmt(d.opened_at)}</td></tr>
          <tr><td>قفلها</td><td>{d.closed_by_name || "—"}</td><td>{d.closed_at ? fmt(d.closed_at) : "—"}</td></tr>
          <tr><td>عدد الفواتير</td><td>{data.invoiceCount}</td><td>إجمالي المبيعات {money(data.sales, "EGP", "ar")}</td></tr>
        </tbody>
      </table>

      <div className="shift-section">المبيعات حسب طريقة الدفع</div>
      <table className="shift-table">
        <thead>
          <tr><th>الطريقة</th><th>المبلغ</th></tr>
        </thead>
        <tbody>
          {METHODS.map((m) => (
            <tr key={m}><td>{METHOD_AR[m]}</td><td className="num">{money(Number(data.byMethod?.[m] || 0), "EGP", "ar")}</td></tr>
          ))}
          <tr className="shift-total"><td>الإجمالي</td><td className="num">{money(data.sales, "EGP", "ar")}</td></tr>
        </tbody>
      </table>

      {withdrawals.length ? (
        <>
          <div className="shift-section">مسحوبات خلال الوردية</div>
          <table className="shift-table">
            <thead>
              <tr><th>الوقت</th><th>الطريقة</th><th>المبلغ</th><th>ملاحظة</th></tr>
            </thead>
            <tbody>
              {withdrawals.map((m: any) => (
                <tr key={m.id}>
                  <td>{fmt(m.created_at)}</td>
                  <td>{METHOD_AR[String(m.method)] || m.method}</td>
                  <td className="num">{money(Math.abs(Number(m.amount || 0)), "EGP", "ar")}</td>
                  <td>{m.note || ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      <div className="shift-section">الخزنة: المتوقع والمعدود</div>
      <table className="shift-table">
        <thead>
          <tr><th>الطريقة</th><th>المتوقع</th><th>المعدود</th><th>الفرق</th></tr>
        </thead>
        <tbody>
          {METHODS.map((m) => {
            const diff = Math.round((Number(counted[m] || 0) - Number(expected[m] || 0)) * 100) / 100;
            return (
              <tr key={m}>
                <td>{METHOD_AR[m]}</td>
                <td className="num">{money(Number(expected[m] || 0), "EGP", "ar")}</td>
                <td className="num">{money(Number(counted[m] || 0), "EGP", "ar")}</td>
                <td className="num">{diff === 0 ? "0" : (diff > 0 ? "+" : "") + money(diff, "EGP", "ar")}</td>
              </tr>
            );
          })}
          <tr className="shift-total">
            <td>الإجمالي</td>
            <td className="num">{money(net, "EGP", "ar")}</td>
            <td className="num">{money(net + diffTotal, "EGP", "ar")}</td>
            <td className="num">{diffTotal === 0 ? "0" : (diffTotal > 0 ? "+" : "") + money(diffTotal, "EGP", "ar")}</td>
          </tr>
        </tbody>
      </table>

      {format === "a4" ? (
        <>
          <div className="shift-section">فواتير الوردية</div>
          <table className="shift-table">
            <thead>
              <tr><th>فاتورة</th><th>الوقت</th><th>الكاشير</th><th>الطريقة</th><th>المدفوع</th></tr>
            </thead>
            <tbody>
              {(data.invoices || []).map((r: any) => (
                <tr key={r.id}>
                  <td>{r.number}</td>
                  <td>{fmt(r.paid_at)}</td>
                  <td>{r.user_name || ""}</td>
                  <td>{METHOD_AR[String(r.method)] || r.method}</td>
                  <td className="num">{money(Number(r.amount || 0), "EGP", "ar")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      <div className="shift-foot">
        <div className="sign-line">توقيع اللي قفل: ..............................</div>
        <div className="shift-thanks">NEXORA · شكراً</div>
      </div>

      <div className="shift-actions">
        <button onClick={() => window.print()}>طباعة</button>
      </div>
    </div>
  );
}
