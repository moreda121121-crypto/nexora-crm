import React, { useEffect, useState } from "react";
import { api, fmtDate, money } from "../api";
import { useApp } from "../App";
import { Button, EmptyState, Field, Icon, Input, Modal, Select, Spinner, useToast } from "../ui";

// الخزنة: the money that moved today, in the three ways this shop is paid.
// Nothing here is a typed-in total. Every figure is the sum of the moves the
// till and the purchase invoices wrote down, so the cash in the box and the
// number on this screen cannot disagree.
const METHODS = ["cash", "vodafone", "instapay"];
const METHOD_DOT: Record<string, string> = { cash: "#1F9D6B", vodafone: "#D62B2B", instapay: "#6D3BF5" };

export default function DrawerPage() {
  const { t, locale, can } = useApp();
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<any>({ open: false, direction: 1, method: "cash", amount: "", note: "" });

  const load = async () => {
    setLoading(true);
    try {
      setData(await api.get<any>("/api/drawer"));
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const methodLabel = (m: string) => t(`invoices.payMethod${m.charAt(0).toUpperCase()}${m.slice(1)}`);

  const submit = async () => {
    const amount = Number(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.push(t("invoices.amountRequired"), "error");
      return;
    }
    setBusy(true);
    try {
      await api.post("/api/drawer/moves", { direction: form.direction, method: form.method, amount, note: form.note });
      setForm({ open: false, direction: 1, method: "cash", amount: "", note: "" });
      await load();
      toast.push(t("drawer.saved"), "ok");
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setBusy(false);
    }
  };

  const totals = data?.totals ?? { cash: 0, vodafone: 0, instapay: 0 };
  const grand = METHODS.reduce((sum, m) => sum + Number(totals[m] || 0), 0);
  const moves: any[] = data?.moves ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("drawer.title")}</h1>
          <p className="page-sub">
            {t("drawer.subtitle")}
            {data?.drawer ? ` · ${fmtDate(data.drawer.day, locale)}` : ""}
          </p>
        </div>
        <div className="page-actions">
          <Button icon="refresh" variant="ghost" onClick={load} loading={loading}>
            {t("common.refresh")}
          </Button>
          {can("manage_finance") ? (
            <>
              <Button icon="plus" onClick={() => setForm({ ...form, open: true, direction: 1 })}>
                {t("drawer.addIn")}
              </Button>
              <Button icon="arrowUpRight" variant="primary" onClick={() => setForm({ ...form, open: true, direction: -1 })}>
                {t("drawer.addOut")}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <div className="cash-hero">
        <div className="cash-hero-top">
          <div>
            <div className="cash-hero-label">{t("drawer.total")}</div>
            <div className="cash-hero-total">{money(grand, "EGP", locale)}</div>
            <div className="cash-hero-meta">
              {data?.drawer ? `${fmtDate(data.drawer.day, locale)} · ${t("drawer.openedAt")} ${String(data.drawer.opened_at || "").slice(11, 16)}` : t("drawer.subtitle")}
            </div>
          </div>
          <span className="cash-hero-badge">
            <Icon name="drawer" size={14} /> {t("drawer.title")}
          </span>
        </div>
        <div className="cash-tiles">
          {METHODS.map((m) => (
            <div className="cash-tile" key={m}>
              <div className="cash-tile-name">
                <span className="cash-tile-dot" style={{ background: METHOD_DOT[m] }} />
                {methodLabel(m)}
              </div>
              <div className="cash-tile-value">{money(Number(totals[m] || 0), "EGP", locale)}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="cash-ledger">
        <div className="cash-ledger-head">
          <strong>{t("drawer.moves")}</strong>
          <span className="small muted">{moves.length}</span>
        </div>
        {loading ? (
          <div style={{ padding: 24 }}>
            <Spinner label={t("common.loading")} />
          </div>
        ) : moves.length === 0 ? (
          <div style={{ padding: 26 }}>
            <EmptyState icon="drawer" title={t("drawer.empty")} hint={t("drawer.emptyHint")} />
          </div>
        ) : (
          moves.map((m: any) => {
            const inMoney = Number(m.direction) > 0;
            const kind =
              m.reference_type === "invoice_payment"
                ? t("drawer.fromInvoice")
                : m.reference_type === "purchase"
                ? t("drawer.toPurchase")
                : t("drawer.manual");
            return (
              <div className="cash-move" key={m.id}>
                <span className="cash-move-icon" style={{ color: inMoney ? "var(--ok)" : "var(--danger)" }}>
                  <Icon name={inMoney ? "trend" : "arrowUpRight"} size={16} />
                </span>
                <div className="cash-move-main">
                  <div className="cash-move-title">
                    {kind}
                    {m.note ? ` · ${m.note}` : ""}
                  </div>
                  <div className="cash-move-sub">
                    {methodLabel(String(m.method || "cash"))} · {String(m.created_at || "").slice(11, 16)}
                    {m.user_name ? ` · ${m.user_name}` : ""}
                  </div>
                </div>
                <div className={`cash-move-amount ${inMoney ? "cash-in" : "cash-out"}`}>
                  {inMoney ? "+" : "−"}
                  {money(m.amount, "EGP", locale)}
                </div>
              </div>
            );
          })
        )}
      </div>

      <Modal
        open={form.open}
        onClose={() => setForm({ ...form, open: false })}
        title={form.direction > 0 ? t("drawer.addIn") : t("drawer.addOut")}
        subtitle={t("drawer.manualHint")}
        width={480}
        footer={
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setForm({ ...form, open: false })}>
              {t("common.cancel")}
            </Button>
            <Button icon="check" variant="primary" loading={busy} onClick={submit}>
              {t("common.save")}
            </Button>
          </div>
        }
      >
        <div className="form-grid">
          <Field label={t("common.amount")}>
            <Input
              type="number"
              step="0.01"
              min="0"
              autoFocus
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
            />
          </Field>
          <Field label={t("drawer.method")}>
            <Select
              value={form.method}
              onChange={(e) => setForm({ ...form, method: e.target.value })}
              options={METHODS.map((m) => ({ value: m, label: methodLabel(m) }))}
            />
          </Field>
          <Field label={t("drawer.note")}>
            <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Field>
        </div>
      </Modal>
    </>
  );
}
