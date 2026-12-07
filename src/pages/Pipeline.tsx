import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, fmtDate, money } from "../api";
import { useApp } from "../App";
import Attachments from "../Attachments";
import { Avatar, Button, Field, Icon, IconButton, Input, Modal, Select, Spinner, Textarea, useToast } from "../ui";

export default function Pipeline() {
  const { t, locale, currency, boot, can, refresh } = useApp();
  const stages = boot.stages;
  const toast = useToast();
  const [deals, setDeals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [owner, setOwner] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const [contacts, setContacts] = useState<any[]>([]);
  const [companies, setCompanies] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get<any>(`/api/deals${owner ? `?owner=${owner}` : ""}`);
      setDeals(res.rows);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [owner]);

  useEffect(() => {
    api.get<any>("/api/contacts?pageSize=50").then((r) => setContacts(r.rows)).catch(() => {});
    api.get<any>("/api/companies").then((r) => setCompanies(r.rows)).catch(() => {});
  }, []);

  const move = async (dealId: string, stageId: string) => {
    const deal = deals.find((d) => d.id === dealId);
    if (!deal || deal.stage_id === stageId) return;
    setDeals((prev) => prev.map((d) => (d.id === dealId ? { ...d, stage_id: stageId } : d)));
    try {
      await api.patch(`/api/deals/${dealId}`, { stage_id: stageId });
      await refresh();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
      load();
    }
  };

  const totals = useMemo(() => {
    const open = deals.filter((d) => !["won", "lost"].includes(d.stage_id));
    const value = open.reduce((s, d) => s + Number(d.value), 0);
    const weighted = open.reduce((s, d) => {
      const st = stages.find((x: any) => x.key === d.stage_id);
      return s + (Number(d.value) * (st?.probability ?? 0)) / 100;
    }, 0);
    return { value, weighted, count: open.length };
  }, [deals, stages]);

  const save = async () => {
    if (!form.title?.trim()) return toast.push(t("pipeline.dealTitle"), "error");
    setSaving(true);
    try {
      if (editing?.id) await api.patch(`/api/deals/${editing.id}`, form);
      else await api.post("/api/deals", form);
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

  if (loading && deals.length === 0) return <Spinner label={t("common.loading")} />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("pipeline.title")}</h1>
          <p className="page-sub">
            {t("pipeline.subtitle")} · {money(totals.value, currency, locale)} {t("pipeline.total")} ·{" "}
            {money(totals.weighted, currency, locale)} {t("pipeline.weighted")}
          </p>
        </div>
        <div className="page-actions">
          <Button icon="download" onClick={() => api.download("/api/export/deals.csv", "deals.csv")}>
            {t("common.exportCsv")}
          </Button>
          <Select
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
            options={[{ value: "", label: t("pipeline.allOwners") }, ...boot.users.map((u: any) => ({ value: u.id, label: u.name }))]}
          />
          <Button
            icon="plus"
            variant="primary"
            onClick={() => {
              setEditing({ id: null });
              setForm({ stage_id: "new", value: 0, currency, owner_id: boot.me.id });
            }}
          >
            {t("pipeline.add")}
          </Button>
        </div>
      </div>

      <div className="board">
        {stages.map((stage: any) => {
          const colDeals = deals.filter((d) => d.stage_id === stage.key);
          const sum = colDeals.reduce((s, d) => s + Number(d.value), 0);
          return (
            <div
              key={stage.key}
              className={`col ${overStage === stage.key ? "over" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOverStage(stage.key);
              }}
              onDragLeave={() => setOverStage((s) => (s === stage.key ? null : s))}
              onDrop={(e) => {
                e.preventDefault();
                setOverStage(null);
                const id = e.dataTransfer.getData("text/plain") || dragId;
                if (id) move(id, stage.key);
                setDragId(null);
              }}
            >
              <div className="col-head">
                <i className="dot" style={{ background: stage.color }} />
                <strong>{locale === "ar" ? stage.name_ar : stage.name_en}</strong>
                <span className="n">{colDeals.length}</span>
                <span className="col-sum">{money(sum, currency, locale)}</span>
              </div>
              <div className="col-body">
                {colDeals.length === 0 ? <div className="col-empty">{t("pipeline.empty")}</div> : null}
                {colDeals.map((deal: any) => (
                  <div
                    key={deal.id}
                    className={`deal-card ${dragId === deal.id ? "dragging" : ""}`}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", deal.id);
                      e.dataTransfer.effectAllowed = "move";
                      setDragId(deal.id);
                    }}
                    onDragEnd={() => setDragId(null)}
                    onClick={() => {
                      setEditing(deal);
                      setForm(deal);
                    }}
                  >
                    <h4>{deal.title}</h4>
                    <div className="co">{deal.company_name || deal.contact_name || "—"}</div>
                    <div className="meta">
                      <span className="deal-value">{money(deal.value, deal.currency || currency, locale)}</span>
                      <span className="deal-due">
                        <Avatar name={deal.owner_name || "—"} hue={deal.owner_hue ?? 265} size={18} />
                        {deal.expected_close ? fmtDate(deal.expected_close, locale, { day: "numeric", month: "short" }) : ""}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.id ? t("common.edit") : t("pipeline.newTitle")}
        footer={
          <>
            {editing?.id && can("delete_records") ? (
              <Button
                variant="ghost"
                icon="trash"
                style={{ marginInlineEnd: "auto", color: "var(--danger)" }}
                onClick={async () => {
                  await api.del(`/api/deals/${editing.id}`);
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
          <Field label={t("pipeline.dealTitle")} className="span-2">
            <Input value={form.title || ""} onChange={(e) => setForm({ ...form, title: e.target.value })} autoFocus />
          </Field>
          <Field label={t("common.company")}>
            <Select
              value={form.company_id || ""}
              onChange={(e) => setForm({ ...form, company_id: e.target.value })}
              options={[{ value: "", label: t("common.none") }, ...companies.map((c: any) => ({ value: c.id, label: c.name }))]}
            />
          </Field>
          <Field label={t("contacts.contact")}>
            <Select
              value={form.contact_id || ""}
              onChange={(e) => setForm({ ...form, contact_id: e.target.value })}
              options={[{ value: "", label: t("common.none") }, ...contacts.map((c: any) => ({ value: c.id, label: c.name }))]}
            />
          </Field>
          <Field label={t("common.value")}>
            <Input type="number" value={form.value ?? 0} onChange={(e) => setForm({ ...form, value: Number(e.target.value) })} />
          </Field>
          <Field label={t("pipeline.stage")}>
            <Select
              value={form.stage_id || "new"}
              onChange={(e) => setForm({ ...form, stage_id: e.target.value })}
              options={stages.map((s: any) => ({ value: s.key, label: locale === "ar" ? s.name_ar : s.name_en }))}
            />
          </Field>
          <Field label={t("pipeline.expectedClose")}>
            <Input type="date" value={(form.expected_close || "").slice(0, 10)} onChange={(e) => setForm({ ...form, expected_close: e.target.value })} />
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
        {editing?.id ? (
          <div style={{ marginTop: 16, borderTop: "1px solid var(--line)", paddingTop: 14 }}>
            <Attachments entityType="deal" entityId={editing.id} title={t("attachments.title")} hint={t("attachments.hint")} />
          </div>
        ) : null}
      </Modal>
    </>
  );
}
