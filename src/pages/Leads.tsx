import React, { useEffect, useState } from "react";
import { api, fmtDate, num } from "../api";
import { useApp } from "../App";
import { Avatar, Button, EmptyState, Field, Icon, Input, Modal, Pill, Select, Spinner, Textarea, useToast } from "../ui";

const STATUS_TONE: Record<string, string> = {
  new: "soft",
  contacted: "warn",
  qualified: "purple",
  unqualified: "danger",
  converted: "ok",
};

export default function Leads() {
  const { t, locale, boot, can, refresh } = useApp();
  const toast = useToast();
  const [status, setStatus] = useState("");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const [converting, setConverting] = useState<any>(null);
  const [convertForm, setConvertForm] = useState<any>({ create_deal: false, deal_value: 0 });
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setData(await api.get<any>(`/api/leads${status ? `?status=${status}` : ""}`));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
  }, [status]);

  const save = async () => {
    if (!form.name?.trim()) return toast.push(locale === "ar" ? "الاسم مطلوب" : "Name is required", "error");
    setSaving(true);
    try {
      if (editing?.id) await api.patch(`/api/leads/${editing.id}`, form);
      else await api.post("/api/leads", form);
      toast.push(t("common.saved"));
      setEditing(null);
      await load();
      await refresh();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setSaving(false);
    }
  };

  const doConvert = async () => {
    try {
      await api.post(`/api/leads/${converting.id}/convert`, convertForm);
      toast.push(t("common.saved"));
      setConverting(null);
      await load();
      await refresh();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const counts = data?.counts ?? {};

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("leads.title")}</h1>
          <p className="page-sub">{t("leads.subtitle")}</p>
        </div>
        <div className="page-actions">
          <Button
            icon="plus"
            variant="primary"
            onClick={() => {
              setEditing({ id: null });
              setForm({ status: "new", source: "Manual", score: 50, owner_id: boot.me.id });
            }}
          >
            {t("leads.add")}
          </Button>
        </div>
      </div>

      <div className="tabs">
        {[
          { key: "", label: t("leads.all"), count: counts.total },
          { key: "new", label: t("leads.new"), count: counts.new_count },
          { key: "contacted", label: t("leads.contacted"), count: counts.contacted },
          { key: "qualified", label: t("leads.qualified"), count: counts.qualified },
          { key: "unqualified", label: t("leads.unqualified"), count: counts.unqualified },
          { key: "converted", label: t("leads.converted"), count: counts.converted },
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
          <EmptyState icon="leads" title={t("leads.empty")} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>{t("common.name")}</th>
                <th>{t("common.company")}</th>
                <th>{t("leads.source")}</th>
                <th>{t("leads.score")}</th>
                <th>{t("common.status")}</th>
                <th>{t("common.owner")}</th>
                <th>{t("common.date")}</th>
                <th style={{ width: 150 }} />
              </tr>
            </thead>
            <tbody>
              {data.rows.map((lead: any) => (
                <tr key={lead.id} onClick={() => { setEditing(lead); setForm(lead); }}>
                  <td>
                    <div className="cell-name">
                      <strong>{lead.name}</strong>
                      <span>{lead.email}</span>
                    </div>
                  </td>
                  <td>{lead.company_name || "—"}</td>
                  <td className="cell-muted">{lead.source}</td>
                  <td>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                      <span style={{ width: 46, height: 5, background: "var(--surface-3)", borderRadius: 9, overflow: "hidden" }}>
                        <span
                          style={{
                            display: "block",
                            width: `${lead.score}%`,
                            height: "100%",
                            background: lead.score > 75 ? "var(--ok)" : lead.score > 50 ? "var(--purple)" : "var(--muted-2)",
                          }}
                        />
                      </span>
                      <em style={{ fontStyle: "normal", fontSize: 11.5, color: "var(--muted)" }}>{lead.score}</em>
                    </span>
                  </td>
                  <td>
                    <Pill tone={STATUS_TONE[lead.status]}>{t(`leads.${lead.status}`)}</Pill>
                  </td>
                  <td>
                    <span className="cell-owner">
                      <Avatar name={lead.owner_name || "—"} hue={lead.owner_hue ?? 265} size={22} />
                      {lead.owner_name || "—"}
                    </span>
                  </td>
                  <td className="cell-muted">{fmtDate(lead.created_at, locale, { day: "numeric", month: "short" })}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {lead.status !== "converted" ? (
                      <Button
                        size="sm"
                        variant="quiet"
                        icon="arrowRight"
                        onClick={() => {
                          setConverting(lead);
                          setConvertForm({ create_deal: false, deal_value: 0, company_name: lead.company_name });
                        }}
                      >
                        {t("leads.convert")}
                      </Button>
                    ) : (
                      <Pill tone="ok">{t("leads.convertedTo")}</Pill>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.id ? t("leads.convertTitle") : t("leads.newTitle")}
        footer={
          <>
            {editing?.id && can("delete_records") ? (
              <Button
                variant="ghost"
                icon="trash"
                style={{ marginInlineEnd: "auto", color: "var(--danger)" }}
                onClick={async () => {
                  await api.del(`/api/leads/${editing.id}`);
                  setEditing(null);
                  await load();
                }}
              >
                {t("common.delete")}
              </Button>
            ) : null}
            <Button onClick={() => setEditing(null)}>{t("common.cancel")}</Button>
            <Button variant="primary" loading={saving} onClick={save}>
              {editing?.id ? t("common.save") : t("common.create")}
            </Button>
          </>
        }
      >
        <div className="form-grid">
          <Field label={t("leads.contactName")}>
            <Input value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
          </Field>
          <Field label={t("leads.companyName")}>
            <Input value={form.company_name || ""} onChange={(e) => setForm({ ...form, company_name: e.target.value })} />
          </Field>
          <Field label={t("common.email")}>
            <Input value={form.email || ""} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label={t("common.phone")}>
            <Input value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label={t("leads.source")}>
            <Input value={form.source || ""} onChange={(e) => setForm({ ...form, source: e.target.value })} />
          </Field>
          <Field label={t("common.status")}>
            <Select
              value={form.status || "new"}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
              options={["new", "contacted", "qualified", "unqualified", "converted"].map((s) => ({ value: s, label: t(`leads.${s}`) }))}
            />
          </Field>
          <Field label={t("leads.score")}>
            <Input type="number" min={0} max={100} value={form.score ?? 50} onChange={(e) => setForm({ ...form, score: Number(e.target.value) })} />
          </Field>
          <Field label={t("common.owner")}>
            <Select
              value={form.owner_id || ""}
              onChange={(e) => setForm({ ...form, owner_id: e.target.value })}
              options={boot.users.map((u: any) => ({ value: u.id, label: u.name }))}
            />
          </Field>
          <Field label={t("common.notes")} className="span-2">
            <Textarea value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={!!converting}
        onClose={() => setConverting(null)}
        title={t("leads.convertTitle")}
        subtitle={t("leads.convertHint")}
        width={520}
        footer={
          <>
            <Button onClick={() => setConverting(null)}>{t("common.cancel")}</Button>
            <Button variant="primary" icon="arrowRight" onClick={doConvert}>
              {t("leads.convert")}
            </Button>
          </>
        }
      >
        <div className="stack">
          <div className="row" style={{ gap: 10 }}>
            <Avatar name={converting?.name || ""} hue={268} size={36} />
            <div>
              <strong>{converting?.name}</strong>
              <div className="small muted">{converting?.company_name}</div>
            </div>
          </div>
          <Field label={t("leads.companyName")}>
            <Input value={convertForm.company_name || ""} onChange={(e) => setConvertForm({ ...convertForm, company_name: e.target.value })} />
          </Field>
          <label className="row" style={{ gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={!!convertForm.create_deal}
              onChange={(e) => setConvertForm({ ...convertForm, create_deal: e.target.checked })}
            />
            {t("leads.createDeal")}
          </label>
          {convertForm.create_deal ? (
            <Field label={t("leads.dealValue")}>
              <Input
                type="number"
                value={convertForm.deal_value ?? 0}
                onChange={(e) => setConvertForm({ ...convertForm, deal_value: Number(e.target.value) })}
              />
            </Field>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
