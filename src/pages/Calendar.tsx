import React, { useEffect, useMemo, useState } from "react";
import { api, fmtTime, isoDay } from "../api";
import { useApp } from "../App";
import { Avatar, Button, Field, Icon, Input, Modal, Select, Spinner, Textarea, useToast } from "../ui";

export default function CalendarPage() {
  const { t, locale, boot, can } = useApp();
  const toast = useToast();
  const [cursor, setCursor] = useState(() => new Date());
  const [events, setEvents] = useState<any[]>([]);
  const [feedBusy, setFeedBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const [contacts, setContacts] = useState<any[]>([]);

  const range = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const start = new Date(first);
    start.setDate(first.getDate() - ((first.getDay() + 6) % 7));
    const end = new Date(start);
    end.setDate(start.getDate() + 42);
    return { start, end };
  }, [cursor]);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get<any>(`/api/events?from=${range.start.toISOString()}&to=${range.end.toISOString()}`);
      setEvents(res.rows);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [range.start.toISOString()]);

  useEffect(() => {
    api.get<any>("/api/contacts?pageSize=50").then((r) => setContacts(r.rows)).catch(() => {});
  }, []);

  const days = useMemo(() => {
    const out: Date[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(range.start);
      d.setDate(range.start.getDate() + i);
      out.push(d);
    }
    return out;
  }, [range.start.toISOString()]);

  const byDay = useMemo(() => {
    const map: Record<string, any[]> = {};
    for (const ev of events) {
      const key = isoDay(new Date(ev.start_at));
      (map[key] ||= []).push(ev);
    }
    return map;
  }, [events]);

  const copyFeed = async () => {
    setFeedBusy(true);
    try {
      const res = await api.get<any>("/api/calendar/feed");
      const url = `${window.location.origin}${res.path}`;
      try {
        await navigator.clipboard.writeText(url);
        toast.push(t("calendar.feedCopied"));
      } catch {
        window.prompt(t("calendar.subscribe"), url);
      }
    } catch {
      toast.push(t("error.generic"), "error");
    } finally {
      setFeedBusy(false);
    }
  };

  const openNew = (day?: Date) => {
    const d = day ?? new Date();
    const start = new Date(d);
    start.setHours(10, 0, 0, 0);
    setEditing({ id: null });
    setForm({
      start_at: start.toISOString().slice(0, 16),
      type: "meeting",
      owner_id: boot.me.id,
    });
  };

  const save = async () => {
    if (!form.title?.trim()) return toast.push(t("calendar.eventTitle"), "error");
    const payload = { ...form, start_at: new Date(form.start_at).toISOString() };
    if (form.end_at) payload.end_at = new Date(form.end_at).toISOString();
    try {
      if (editing?.id) await api.patch(`/api/events/${editing.id}`, payload);
      else await api.post("/api/events", payload);
      setEditing(null);
      await load();
      toast.push(t("common.saved"));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const monthLabel = cursor.toLocaleDateString(locale === "ar" ? "ar-EG" : "en-GB", { month: "long", year: "numeric" });
  const todayKey = isoDay(new Date());
  const dow = locale === "ar"
    ? ["اثن", "ثلا", "أرب", "خمي", "جمع", "سبت", "أحد"]
    : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("calendar.title")}</h1>
          <p className="page-sub">{t("calendar.subtitle")}</p>
        </div>
        <div className="page-actions">
          <Button icon="link" loading={feedBusy} onClick={copyFeed}>
            {t("calendar.subscribe")}
          </Button>
          <Button icon="plus" variant="primary" onClick={() => openNew()}>
            {t("calendar.add")}
          </Button>
        </div>
      </div>

      <div className="cal-head">
        <Button icon="chevronLeft" variant="secondary" size="sm" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))} />
        <span className="cal-title">{monthLabel}</span>
        <Button icon="chevronRight" variant="secondary" size="sm" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))} />
        <Button variant="ghost" size="sm" onClick={() => setCursor(new Date())}>
          {t("calendar.today")}
        </Button>
        {loading ? <span className="small muted">{t("common.loading")}</span> : null}
      </div>

      <div className="cal-grid">
        <div className="cal-dow">
          {dow.map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div className="cal-cells">
          {days.map((d) => {
            const key = isoDay(d);
            const list = byDay[key] ?? [];
            const out = d.getMonth() !== cursor.getMonth();
            return (
              <div
                key={key}
                className={`cal-cell ${out ? "out" : ""} ${key === todayKey ? "today" : ""}`}
                onClick={() => openNew(d)}
              >
                <span className="cal-daynum">{d.getDate()}</span>
                {list.slice(0, 3).map((ev) => (
                  <div
                    key={ev.id}
                    className={`cal-ev ${ev.type}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditing(ev);
                      setForm({ ...ev, start_at: ev.start_at.slice(0, 16), end_at: ev.end_at?.slice(0, 16) });
                    }}
                  >
                    {fmtTime(ev.start_at, locale)} {ev.title}
                  </div>
                ))}
                {list.length > 3 ? <div className="small muted" style={{ marginTop: 3, fontSize: 10 }}>+{list.length - 3} {t("calendar.more")}</div> : null}
              </div>
            );
          })}
        </div>
      </div>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.id ? t("common.edit") : t("calendar.newTitle")}
        footer={
          <>
            {editing?.id && can("edit_records") ? (
              <Button
                variant="ghost"
                icon="trash"
                style={{ marginInlineEnd: "auto", color: "var(--danger)" }}
                onClick={async () => {
                  await api.del(`/api/events/${editing.id}`);
                  setEditing(null);
                  await load();
                }}
              >
                {t("common.delete")}
              </Button>
            ) : null}
            {editing?.id ? (
              <Button icon="download" onClick={() => window.open(`/api/events/${editing.id}.ics`, "_blank")}>
                {t("calendar.exportIcs")}
              </Button>
            ) : null}
            <Button onClick={() => setEditing(null)}>{t("common.cancel")}</Button>
            <Button variant="primary" onClick={save}>
              {editing?.id ? t("common.save") : t("common.create")}
            </Button>
          </>
        }
      >
        <Field label={t("calendar.eventTitle")}>
          <Input value={form.title || ""} onChange={(e) => setForm({ ...form, title: e.target.value })} autoFocus />
        </Field>
        <div className="form-grid">
          <Field label={t("calendar.start")}>
            <Input type="datetime-local" value={form.start_at || ""} onChange={(e) => setForm({ ...form, start_at: e.target.value })} />
          </Field>
          <Field label={t("calendar.end")}>
            <Input type="datetime-local" value={form.end_at || ""} onChange={(e) => setForm({ ...form, end_at: e.target.value })} />
          </Field>
          <Field label={t("calendar.type")}>
            <Select
              value={form.type || "meeting"}
              onChange={(e) => setForm({ ...form, type: e.target.value })}
              options={["meeting", "call", "demo"].map((x) => ({ value: x, label: t(`calendar.${x}`) }))}
            />
          </Field>
          <Field label={t("calendar.location")}>
            <Input value={form.location || ""} onChange={(e) => setForm({ ...form, location: e.target.value })} />
          </Field>
          <Field label={t("tasks.linkedContact")} className="span-2">
            <Select
              value={form.contact_id || ""}
              onChange={(e) => setForm({ ...form, contact_id: e.target.value })}
              options={[{ value: "", label: t("common.none") }, ...contacts.map((c: any) => ({ value: c.id, label: c.name }))]}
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
