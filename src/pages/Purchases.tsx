import React, { useEffect, useState } from "react";
import { api, fmtDate, isoDay, money } from "../api";
import { useApp } from "../App";
import { Button, EmptyState, Field, Icon, Input, Modal, Pill, Select, Spinner, Textarea, useToast } from "../ui";

// فواتير الشراء: what the shop bought, at what it cost, and what is still owed
// on it. Saving one brings the goods into stock at that cost, which is the only
// place a real cost per piece comes from.
const METHODS = ["cash", "vodafone", "instapay"];
const STATUS_TONE: Record<string, string> = { paid: "ok", partial: "warn", unpaid: "soft" };

export default function Purchases() {
  const { t, locale, can } = useApp();
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [payFor, setPayFor] = useState<any>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("cash");
  const [form, setForm] = useState<any>({
    supplier: "",
    supplier_phone: "",
    issue_date: isoDay(new Date()),
    notes: "",
    pay_now: true,
    payment_method: "cash",
    items: [{ product_id: "", description: "", qty: 1, unit_cost: 0 }],
  });

  const methodLabel = (m: string) => t(`invoices.payMethod${m.charAt(0).toUpperCase()}${m.slice(1)}`);

  const load = async () => {
    setLoading(true);
    try {
      const [list, prod] = await Promise.all([api.get<any>("/api/purchases"), api.get<any>("/api/products")]);
      setRows(list.rows || []);
      setProducts(prod.rows || prod.products || []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const setLine = (index: number, patch: any) => {
    const items = form.items.map((it: any, i: number) => (i === index ? { ...it, ...patch } : it));
    setForm({ ...form, items });
  };

  const pickProduct = (index: number, productId: string) => {
    const product = products.find((p: any) => p.id === productId);
    setLine(index, {
      product_id: productId,
      description: product ? product.name : form.items[index].description,
      unit_cost: product ? Number(product.cost || 0) : form.items[index].unit_cost,
    });
  };

  const total = form.items.reduce((sum: number, it: any) => sum + Number(it.qty || 0) * Number(it.unit_cost || 0), 0);

  const save = async () => {
    const items = form.items.filter((it: any) => String(it.description || "").trim() && Number(it.qty) > 0);
    if (!form.supplier.trim()) return toast.push(t("purchases.supplierRequired"), "error");
    if (!items.length) return toast.push(t("invoices.lineItems"), "error");
    setBusy(true);
    try {
      const res = await api.post<{ id: string; number: string }>("/api/purchases", { ...form, items });
      setOpen(false);
      setForm({
        supplier: "",
        supplier_phone: "",
        issue_date: isoDay(new Date()),
        notes: "",
        pay_now: true,
        payment_method: "cash",
        items: [{ product_id: "", description: "", qty: 1, unit_cost: 0 }],
      });
      await load();
      toast.push(`${t("purchases.saved")} · ${res.number}`, "ok");
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setBusy(false);
    }
  };

  const pay = async () => {
    const amount = Number(payAmount);
    if (!Number.isFinite(amount) || amount <= 0) return toast.push(t("invoices.amountRequired"), "error");
    setBusy(true);
    try {
      await api.post(`/api/purchases/${payFor.id}/pay`, { amount, method: payMethod });
      setPayFor(null);
      setPayAmount("");
      await load();
      toast.push(t("purchases.paidOk"), "ok");
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setBusy(false);
    }
  };

  const sumTotal = rows.reduce((sum: number, row: any) => sum + Number(row.total || 0), 0);
  const sumPaid = rows.reduce((sum: number, row: any) => sum + Number(row.paid || 0), 0);
  const sumDue = Math.max(0, Math.round((sumTotal - sumPaid) * 100) / 100);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("purchases.title")}</h1>
          <p className="page-sub">{t("purchases.subtitle")}</p>
        </div>
        <div className="page-actions">
          {can("manage_products") ? (
            <Button icon="plus" variant="primary" onClick={() => setOpen(true)}>
              {t("purchases.new")}
            </Button>
          ) : null}
        </div>
      </div>

      {rows.length > 0 ? (
        <div className="pur-strip">
          <div className="pur-card accent">
            <div className="pur-card-label">
              <Icon name="orders" size={13} /> {t("purchases.spentTotal")}
            </div>
            <div className="pur-card-value">{money(sumTotal, "EGP", locale)}</div>
          </div>
          <div className="pur-card">
            <div className="pur-card-label">
              <Icon name="check" size={13} /> {t("purchases.paidTotal")}
            </div>
            <div className="pur-card-value">{money(sumPaid, "EGP", locale)}</div>
          </div>
          <div className="pur-card">
            <div className="pur-card-label">
              <Icon name="clock" size={13} /> {t("purchases.dueTotal")}
            </div>
            <div className="pur-card-value" style={{ color: sumDue > 0 ? "var(--danger)" : undefined }}>
              {money(sumDue, "EGP", locale)}
            </div>
          </div>
        </div>
      ) : null}

      <div className="table-card">
        {loading ? (
          <Spinner label={t("common.loading")} />
        ) : rows.length === 0 ? (
          <EmptyState icon="orders" title={t("purchases.empty")} hint={t("purchases.emptyHint")} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>{t("purchases.number")}</th>
                <th>{t("purchases.supplier")}</th>
                <th>{t("invoices.issueDate")}</th>
                <th>{t("purchases.lines")}</th>
                <th>{t("invoices.status")}</th>
                <th style={{ textAlign: "end" }}>{t("common.total")}</th>
                <th style={{ textAlign: "end" }}>{t("invoices.paidSoFar")}</th>
                <th style={{ textAlign: "end" }}>{t("invoices.remaining")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row: any) => {
                const due = Math.max(0, Number(row.total || 0) - Number(row.paid || 0));
                return (
                  <tr key={row.id}>
                    <td className="cell-strong">{row.number}</td>
                    <td>
                      <div className="cell-name">
                        <strong>{row.supplier}</strong>
                        <span>{row.supplier_phone || ""}</span>
                      </div>
                    </td>
                    <td className="cell-muted">{fmtDate(row.issue_date, locale, { day: "numeric", month: "short" })}</td>
                    <td className="cell-muted">{row.lines}</td>
                    <td>
                      <Pill tone={STATUS_TONE[row.status] || "soft"}>{t(`purchases.${row.status || "unpaid"}`)}</Pill>
                    </td>
                    <td style={{ textAlign: "end", fontWeight: 600 }}>{money(row.total, row.currency || "EGP", locale)}</td>
                    <td style={{ textAlign: "end" }}>{money(row.paid || 0, row.currency || "EGP", locale)}</td>
                    <td style={{ textAlign: "end" }}>{money(due, row.currency || "EGP", locale)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      {due > 0 && can("manage_finance") ? (
                        <Button
                          icon="check"
                          variant="ghost"
                          onClick={() => {
                            setPayFor(row);
                            setPayAmount(String(due));
                            setPayMethod("cash");
                          }}
                        >
                          {t("purchases.pay")}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("purchases.new")}
        subtitle={t("purchases.newHint")}
        width={860}
        footer={
          <div style={{ display: "flex", gap: 8, justifyContent: "space-between", alignItems: "center" }}>
            <strong>{t("common.total")}: {money(total, "EGP", locale)}</strong>
            <div style={{ display: "flex", gap: 8 }}>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button icon="check" variant="primary" loading={busy} onClick={save}>
                {t("common.save")}
              </Button>
            </div>
          </div>
        }
      >
        <div className="form-grid">
          <Field label={t("purchases.supplier")}>
            <Input autoFocus value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} />
          </Field>
          <Field label={t("purchases.supplierPhone")}>
            <Input dir="ltr" value={form.supplier_phone} onChange={(e) => setForm({ ...form, supplier_phone: e.target.value })} />
          </Field>
          <Field label={t("invoices.issueDate")}>
            <Input type="date" value={form.issue_date} onChange={(e) => setForm({ ...form, issue_date: e.target.value })} />
          </Field>
          <Field label={t("drawer.method")}>
            <Select
              value={form.payment_method}
              onChange={(e) => setForm({ ...form, payment_method: e.target.value })}
              options={METHODS.map((m) => ({ value: m, label: methodLabel(m) }))}
            />
          </Field>
        </div>

        <div style={{ marginTop: 14 }}>
          {form.items.map((it: any, index: number) => (
            <div className="pur-line" key={index}>
              <Field label={index === 0 ? t("purchases.item") : undefined}>
                <Select
                  value={it.product_id || ""}
                  onChange={(e) => pickProduct(index, e.target.value)}
                  options={[
                    { value: "", label: t("purchases.freeLine") },
                    ...products.map((p: any) => ({ value: p.id, label: `${p.name}${p.code ? ` · ${p.code}` : ""}` })),
                  ]}
                />
              </Field>
              <Field label={index === 0 ? t("invoices.description") : undefined}>
                <Input value={it.description} onChange={(e) => setLine(index, { description: e.target.value })} />
              </Field>
              <Field label={index === 0 ? t("invoices.qty") : undefined}>
                <Input type="number" min="0" step="1" value={it.qty} onChange={(e) => setLine(index, { qty: e.target.value })} />
              </Field>
              <Field label={index === 0 ? t("purchases.unitCost") : undefined}>
                <Input type="number" min="0" step="0.01" value={it.unit_cost} onChange={(e) => setLine(index, { unit_cost: e.target.value })} />
              </Field>
              <Button
                icon="trash"
                variant="ghost"
                onClick={() => setForm({ ...form, items: form.items.filter((_: any, i: number) => i !== index) })}
              />
            </div>
          ))}
          <Button icon="plus" variant="ghost" onClick={() => setForm({ ...form, items: [...form.items, { product_id: "", description: "", qty: 1, unit_cost: 0 }] })}>
            {t("invoices.addItem")}
          </Button>
        </div>

        <div style={{ marginTop: 12 }}>
          <Field label={t("invoices.notes")}>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={!!payFor}
        onClose={() => setPayFor(null)}
        title={`${t("purchases.pay")} · ${payFor?.number || ""}`}
        subtitle={payFor ? `${payFor.supplier} · ${t("invoices.remaining")}: ${money(Math.max(0, Number(payFor.total) - Number(payFor.paid || 0)), "EGP", locale)}` : ""}
        width={480}
        footer={
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setPayFor(null)}>
              {t("common.cancel")}
            </Button>
            <Button icon="check" variant="primary" loading={busy} onClick={pay}>
              {t("common.save")}
            </Button>
          </div>
        }
      >
        <div className="form-grid">
          <Field label={t("invoices.paymentAmount")}>
            <Input type="number" step="0.01" min="0" autoFocus value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
          </Field>
          <Field label={t("drawer.method")}>
            <Select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value)}
              options={METHODS.map((m) => ({ value: m, label: methodLabel(m) }))}
            />
          </Field>
        </div>
      </Modal>
    </>
  );
}
