import React, { useEffect, useState } from "react";
import { api, fmtDate, isoDay } from "../api";
import { useApp } from "../App";
import { Avatar, Button, EmptyState, Field, Icon, Input, Modal, Pill, Select, Spinner, Textarea, useToast } from "../ui";

export default function Tasks() {
  const { t, locale, boot, can, refresh } = useApp();
  const toast = useToast();
  const [scope, setScope] = useState("open");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const [contacts, setContacts] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (scope === "mine") params.set("scope", "mine");
      else if (scope !== "all") params.set("scope", scope);
      setData(await api.get<any>(`/api/tasks?${params}`));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [scope]);

  useEffect(() => {
    api.get<any>("/api/contacts?pageSize=50").then((r) => setContacts(r.rows)).catch(() => {});
  }, []);

  const toggle = async (task: any) => {
    try {
      await api.patch(`/api/tasks/${task.id}`, { status: task.status === "done" ? "open" : "done" });
      await load();
      await refresh();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const save = async () => {
    if (!form.title?.trim()) return toast.push(t("tasks.taskTitle"), "error");
    setSaving(true);
    try {
      if (editing?.id) await api.patch(`/api/tasks/${editing.id}`, form);
      else await api.post("/api/tasks", form);
      setEditing(null);
      await load();
      await refresh();
      toast.push(t("common.saved"));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setSaving(false);
    }
  };

  const today = isoDay(new Date());
  const counts = data?.counts ?? {};

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("tasks.title")}</h1>
          <p className="page-sub">
            {t("tasks.subtitle")} · {counts.open_count ?? 0} {t("tasks.openCount")} · {counts.overdue ?? 0} {t("tasks.overdue")}
          </p>
        </div>
        <div className="page-actions">
          <Button
            icon="plus"
            variant="primary"
            onClick={() => {
              setEditing({ id: null });
              setForm({ priority: "normal", assignee_id: boot.me.id, due_date: today });
            }}
          >
            {t("tasks.add")}
          </Button>
        </div>
      </div>

      <div className="toolbar">
        <div className="segmented">
          {[
            { value: "open", label: t("tasks.open") },
            { value: "mine", label: t("tasks.mine") },
            { value: "done", label: t("tasks.done") },
            { value: "all", label: t("tasks.all") },
          ].map((o) => (
            <button key={o.value} className={scope === o.value ? "active" : ""} onClick={() => setScope(o.value)}>
              {o.label}
            </button>
          ))}
        </div>
      </div>

      <div className="table-card">
        {loading ? (
          <Spinner label={t("common.loading")} />
        ) : (data?.rows ?? []).length === 0 ? (
          <EmptyState icon="tasks" title={t("tasks.empty")} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 44 }} />
                <th>{t("tasks.taskTitle")}</th>
                <th>{t("contacts.contact")}</th>
                <th>{t("common.dueDate")}</th>
                <th>{t("common.priority")}</th>
                <th>{t("common.assignee")}</th>
                <th style={{ width: 44 }} />
              </tr>
            </thead>
            <tbody>
              {data.rows.map((task: any) => {
                const overdue = task.status === "open" && task.due_date && task.due_date < today;
                return (
                  <tr key={task.id} onClick={() => { setEditing(task); setForm(task); }}>
                    <td onClick={(e) => { e.stopPropagation(); toggle(task); }}>
                      <button className="icon-btn" aria-label={t("common.markDone")}>
                        <span
                          style={{
                            width: 16,
                            height: 16,
                            borderRadius: 5,
                            border: task.status === "done" ? "none" : "1.5px solid var(--line-strong)",
                            background: task.status === "done" ? "var(--purple)" : "transparent",
                            display: "grid",
                            placeItems: "center",
                            color: "#fff",
                          }}
                        >
                          {task.status === "done" ? <Icon name="check" size={11} strokeWidth={3} /> : null}
                        </span>
                      </button>
                    </td>
                    <td>
                      <div className="cell-name">
                        <strong style={{ textDecoration: task.status === "done" ? "line-through" : "none", color: task.status === "done" ? "var(--muted)" : undefined }}>
                          {task.title}
                        </strong>
                        {task.deal_title ? <span>{task.deal_title}</span> : null}
                      </div>
                    </td>
                    <td className="cell-muted">{task.contact_name || "—"}</td>
                    <td>
                      <span style={{ color: overdue ? "var(--danger)" : undefined, fontWeight: overdue ? 600 : 400 }}>
                        {task.due_date ? fmtDate(task.due_date, locale, { day: "numeric", month: "short" }) : "—"}
                        {overdue ? ` · ${t("tasks.overdue")}` : ""}
                      </span>
                    </td>
                    <td>
                      <Pill tone={task.priority === "high" ? "danger" : task.priority === "low" ? "soft" : "warn"}>
                        {t(`tasks.${task.priority}`)}
                      </Pill>
                    </td>
                    <td>
                      <span className="cell-owner">
                        <Avatar name={task.assignee_name || "—"} hue={task.assignee_hue ?? 265} size={22} />
                        {task.assignee_name || "—"}
                      </span>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button
                        className="icon-btn"
                        aria-label={t("common.delete")}
                        onClick={async () => {
                          await api.del(`/api/tasks/${task.id}`);
                          await load();
                        }}
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.id ? t("common.edit") : t("tasks.newTitle")}
        footer={
          <>
            <Button onClick={() => setEditing(null)}>{t("common.cancel")}</Button>
            <Button variant="primary" loading={saving} onClick={save}>
              {editing?.id ? t("common.save") : t("common.create")}
            </Button>
          </>
        }
      >
        <Field label={t("tasks.taskTitle")}>
          <Input value={form.title || ""} onChange={(e) => setForm({ ...form, title: e.target.value })} autoFocus />
        </Field>
        <div className="form-grid">
          <Field label={t("common.dueDate")}>
            <Input type="date" value={(form.due_date || "").slice(0, 10)} onChange={(e) => setForm({ ...form, due_date: e.target.value })} />
          </Field>
          <Field label={t("common.priority")}>
            <Select
              value={form.priority || "normal"}
              onChange={(e) => setForm({ ...form, priority: e.target.value })}
              options={["high", "normal", "low"].map((p) => ({ value: p, label: t(`tasks.${p}`) }))}
            />
          </Field>
          <Field label={t("tasks.linkedContact")}>
            <Select
              value={form.contact_id || ""}
              onChange={(e) => setForm({ ...form, contact_id: e.target.value })}
              options={[{ value: "", label: t("common.none") }, ...contacts.map((c: any) => ({ value: c.id, label: c.name }))]}
            />
          </Field>
          <Field label={t("common.assignee")}>
            <Select
              value={form.assignee_id || ""}
              onChange={(e) => setForm({ ...form, assignee_id: e.target.value })}
              options={boot.users.map((u: any) => ({ value: u.id, label: u.name }))}
            />
          </Field>
        </div>
        <Field label={t("common.notes")}>
          <Textarea value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>
      </Modal>
    </>
  );
}
