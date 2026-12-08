import React, { useEffect, useState } from "react";
import { api, fmtDate, money, num, relTime } from "../api";
import { useApp } from "../App";
import { Button, ConfirmButton, EmptyState, Field, Icon, Modal, Pill, Spinner, useToast } from "../ui";

const TONE: Record<string, string> = { new: "purple", processing: "warn", fulfilled: "ok", cancelled: "danger" };

export default function Orders() {
  const { t, locale, currency, can, boot } = useApp();
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");
  const [detail, setDetail] = useState<any>(null);
  const [settings, setSettings] = useState<any>({});
  const [connectOpen, setConnectOpen] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setData(await api.get<any>(`/api/orders${status ? `?status=${status}` : ""}`));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [status]);

  useEffect(() => {
    api.get<any>("/api/settings").then((r) => setSettings(r.settings)).catch(() => {});
  }, []);

  const rotate = async () => {
    setKeyBusy(true);
    try {
      const res = await api.post<{ key: string }>("/api/settings/storefront/key");
      setSettings((s: any) => ({ ...s, storefront_api_key: res.key }));
      toast.push(t("common.saved"));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setKeyBusy(false);
    }
  };

  const setOrderStatus = async (orderId: string, next: string) => {
    try {
      await api.patch(`/api/orders/${orderId}`, { status: next });
      await load();
      if (detail?.id === orderId) setDetail((d: any) => ({ ...d, status: next }));
    } catch (e: any) {
      toast.push(t("error.generic"), "error");
    }
  };

  const deleteOrder = async (orderId: string) => {
    try {
      await api.del(`/api/orders/${orderId}`);
      setDetail(null);
      await load();
      toast.push(t("orders.deleted"));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const endpoint = `${window.location.origin}/api/public/orders`;
  const key = settings.storefront_api_key || "";
  const snippet = `<script>
fetch("${endpoint}", {
  method: "POST",
  headers: { "content-type": "application/json", "x-nexora-key": "${key || "YOUR_KEY"}" },
  body: JSON.stringify({
    customer: { name: "Aya Sultan", email: "aya@example.com", phone: "+20 100 111 2233", address: "12 Nile St", city: "Cairo" },
    items: [{ name: "Launch site", qty: 1, price: 24000 }],
    note: "Call before delivery"
  })
}).then(r => r.json()).then(console.log);
</script>`;

  const counts = data?.counts ?? {};

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("orders.title")}</h1>
          <p className="page-sub">
            {t("orders.subtitle")} · {num(counts.total ?? 0, locale)} {t("orders.title").toLowerCase()} ·{" "}
            {money(counts.revenue ?? 0, currency, locale)}
          </p>
        </div>
        <div className="page-actions">
          <Button icon="download" onClick={() => api.download("/api/export/orders.csv", "orders.csv")}>
            {t("common.exportCsv")}
          </Button>
          <Button icon="store" onClick={() => window.open("/store", "_blank")}>
            {t("orders.openStorefront")}
          </Button>
          {can("manage_settings") ? (
            <Button icon="link" variant="primary" onClick={() => setConnectOpen(true)}>
              {t("orders.connect")}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="tabs">
        {[
          { key: "", label: t("orders.all"), count: counts.total },
          { key: "new", label: t("orders.new"), count: counts.new_count },
          { key: "processing", label: t("orders.processing"), count: counts.processing },
          { key: "fulfilled", label: t("orders.fulfilled"), count: counts.fulfilled },
        ].map((tb) => (
          <button key={tb.key} className={`tab ${status === tb.key ? "active" : ""}`} onClick={() => setStatus(tb.key)}>
            {tb.label}
            <em>{num(tb.count ?? 0, locale)}</em>
          </button>
        ))}
      </div>

      <div className="table-card">
        {loading ? (
          <Spinner label={t("common.loading")} />
        ) : (data?.rows ?? []).length === 0 ? (
          <EmptyState
            icon="orders"
            title={t("orders.empty")}
            action={
              <Button variant="primary" icon="store" onClick={() => window.open("/store", "_blank")}>
                {t("orders.openStorefront")}
              </Button>
            }
          />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>{t("orders.detail")}</th>
                <th>{t("orders.customer")}</th>
                <th>{t("orders.items")}</th>
                <th>{t("common.date")}</th>
                <th>{t("common.status")}</th>
                <th style={{ textAlign: "end" }}>{t("common.total")}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((o: any) => {
                const items = JSON.parse(o.items_json || "[]");
                return (
                  <tr key={o.id} onClick={() => setDetail(o)}>
                    <td className="cell-strong">{o.number}</td>
                    <td>
                      <div className="cell-name">
                        <strong>{o.customer_name}</strong>
                        <span>{o.customer_email}</span>
                      </div>
                    </td>
                    <td className="cell-muted">
                      {items.length} {t("storefront.items")}
                    </td>
                    <td className="cell-muted">{relTime(o.created_at, locale)}</td>
                    <td>
                      <Pill tone={TONE[o.status]}>{t(`orders.${o.status}`)}</Pill>
                    </td>
                    <td style={{ textAlign: "end", fontWeight: 600 }}>{money(o.total, o.currency, locale)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title={detail ? `${t("orders.detail")} · ${detail.number}` : ""}
        width={560}
        footer={
          <>
            {detail && detail.status === "new" ? (
              <Button variant="primary" icon="check" onClick={() => setOrderStatus(detail.id, "processing")}>
                {t("orders.markProcessing")}
              </Button>
            ) : null}
            {detail && detail.status === "processing" ? (
              <Button variant="primary" icon="check" onClick={() => setOrderStatus(detail.id, "fulfilled")}>
                {t("orders.markFulfilled")}
              </Button>
            ) : null}
            {detail ? (
              <ConfirmButton
                title={t("orders.deleteConfirm")}
                confirmLabel={t("orders.delete")}
                cancelLabel={t("common.cancel")}
                onConfirm={() => deleteOrder(detail.id)}
              >
                {t("orders.delete")}
              </ConfirmButton>
            ) : null}
            <Button onClick={() => setDetail(null)}>{t("common.close")}</Button>
          </>
        }
      >
        {detail ? (
          <div className="stack">
            <div className="row" style={{ gap: 10 }}>
              <Pill tone={TONE[detail.status]}>{t(`orders.${detail.status}`)}</Pill>
              <span className="small muted">{fmtDate(detail.created_at, locale)}</span>
            </div>
            <div>
              <div className="inv-label">{t("orders.customer")}</div>
              <div style={{ fontSize: 13, lineHeight: 1.7 }}>
                <strong>{detail.customer_name}</strong>
                <br />
                {detail.customer_email}
                <br />
                {detail.customer_phone}
                <br />
                {detail.address ? `${detail.address}, ${detail.city}` : detail.city}
              </div>
            </div>
            <div>
              <div className="inv-label">{t("orders.items")}</div>
              <table className="inv-table">
                <tbody>
                  {JSON.parse(detail.items_json || "[]").map((it: any, i: number) => (
                    <tr key={i}>
                      <td>
                        {it.name}
                        {it.variant ? <span className="small muted"> · {it.variant}</span> : null}
                      </td>
                      <td className="num">× {it.qty}</td>
                      <td className="num">{money(Number(it.price) * Number(it.qty), detail.currency, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="spread" style={{ marginTop: 10, fontWeight: 600 }}>
                <span>{t("common.total")}</span>
                <span>{money(detail.total, detail.currency, locale)}</span>
              </div>
            </div>
            {detail.note ? (
              <div>
                <div className="inv-label">{t("orders.note")}</div>
                <p className="small">{detail.note}</p>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <Modal
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        title={t("orders.connect")}
        subtitle={t("orders.connectHint")}
        width={680}
        footer={<Button variant="primary" onClick={() => setConnectOpen(false)}>{t("common.close")}</Button>}
      >
        <Field label={t("orders.endpoint")}>
          <div className="row" style={{ gap: 8 }}>
            <code style={{ flex: 1, fontSize: 12, background: "var(--surface-2)", padding: "9px 11px", borderRadius: 8, border: "1px solid var(--line)" }}>
              POST {endpoint}
            </code>
            <Button size="sm" icon="copy" onClick={() => { navigator.clipboard.writeText(endpoint); toast.push(t("common.copied")); }}>
              {t("common.copy")}
            </Button>
          </div>
        </Field>
        <Field label={t("orders.key")} hint={t("orders.rotateHint")}>
          <div className="row" style={{ gap: 8 }}>
            <code style={{ flex: 1, fontSize: 12, background: "var(--surface-2)", padding: "9px 11px", borderRadius: 8, border: "1px solid var(--line)", overflow: "hidden", textOverflow: "ellipsis" }}>
              {key || t("orders.noKey")}
            </code>
            <Button size="sm" icon="key" loading={keyBusy} onClick={rotate}>
              {t("orders.rotate")}
            </Button>
          </div>
        </Field>
        <Field label={t("orders.snippet")}>
          <pre
            style={{
              fontSize: 11,
              background: "#17131f",
              color: "#e9e4f5",
              padding: 14,
              borderRadius: 10,
              overflowX: "auto",
              margin: 0,
              lineHeight: 1.55,
            }}
          >
            {snippet}
          </pre>
        </Field>
        <div className="row" style={{ gap: 8 }}>
          <Button
            size="sm"
            icon="copy"
            onClick={() => {
              navigator.clipboard.writeText(snippet);
              toast.push(t("common.copied"));
            }}
          >
            {t("common.copy")}
          </Button>
          <Button size="sm" icon="store" onClick={() => window.open("/store", "_blank")}>
            {t("orders.openStorefront")}
          </Button>
        </div>
      </Modal>
    </>
  );
}
