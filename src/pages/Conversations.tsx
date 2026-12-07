import React, { useEffect, useMemo, useState } from "react";
import { api, relTime } from "../api";
import { useApp } from "../App";
import { Avatar, Button, EmptyState, Field, Icon, IconButton, Input, Modal, Pill, Select, Spinner, Textarea, useToast } from "../ui";

const CHANNEL_ICON: Record<string, string> = { whatsapp: "whatsapp", instagram: "instagram", facebook: "facebook", email: "mail", call: "phone" };

export default function Conversations({ id }: { id?: string }) {
  const { t, locale, boot, can, navigate } = useApp();
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState("all");
  const [channel, setChannel] = useState("");
  const [thread, setThread] = useState<any>(null);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newForm, setNewForm] = useState<any>({ channel: "whatsapp" });
  const [contacts, setContacts] = useState<any[]>([]);

  const load = async (keep?: string) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (channel) params.set("channel", channel);
      if (scope === "mine") params.set("scope", "mine");
      if (scope === "unread") params.set("scope", "unread");
      const res = await api.get<any>(`/api/conversations?${params}`);
      setData(res);
      const target = keep || id || res.rows[0]?.id;
      if (target) await openThread(target);
      else setThread(null);
    } finally {
      setLoading(false);
    }
  };

  const openThread = async (cid: string) => {
    const res = await api.get<any>(`/api/conversations/${cid}`);
    setThread(res);
    if (res.conversation.unread > 0) {
      await api.post(`/api/conversations/${cid}/read`);
      setData((prev: any) =>
        prev ? { ...prev, rows: prev.rows.map((r: any) => (r.id === cid ? { ...r, unread: 0 } : r)) } : prev
      );
    }
  };

  useEffect(() => {
    load(id);
  }, [scope, channel]);

  useEffect(() => {
    if (id) openThread(id);
  }, [id]);

  useEffect(() => {
    api.get<any>("/api/contacts?pageSize=50").then((r) => setContacts(r.rows)).catch(() => {});
  }, []);

  const send = async () => {
    if (!reply.trim() || !thread) return;
    setSending(true);
    try {
      await api.post(`/api/conversations/${thread.conversation.id}/messages`, { body: reply });
      setReply("");
      await openThread(thread.conversation.id);
      await load(thread.conversation.id);
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setSending(false);
    }
  };

  const create = async () => {
    if (!newForm.contact_id) return;
    try {
      const res = await api.post<{ id: string }>("/api/conversations", newForm);
      setNewOpen(false);
      setNewForm({ channel: "whatsapp" });
      await load(res.id);
    } catch (e: any) {
      toast.push(t("error.generic"), "error");
    }
  };

  const counts = data?.counts ?? {};

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("conversations.title")}</h1>
          <p className="page-sub">{t("conversations.subtitle")}</p>
        </div>
        <div className="page-actions">
          <Button icon="plus" variant="primary" onClick={() => setNewOpen(true)}>
            {t("conversations.newTitle")}
          </Button>
        </div>
      </div>

      <div className="toolbar">
        <div className="segmented">
          {[
            { value: "all", label: t("conversations.all") },
            { value: "unread", label: `${t("conversations.unread")}${counts.unread ? ` (${counts.unread})` : ""}` },
            { value: "mine", label: t("conversations.mine") },
          ].map((o) => (
            <button key={o.value} className={scope === o.value ? "active" : ""} onClick={() => setScope(o.value)}>
              {o.label}
            </button>
          ))}
        </div>
        <Select
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          options={[
            { value: "", label: `${t("conversations.channels")}: ${t("common.all")}` },
            { value: "whatsapp", label: `WhatsApp (${counts.whatsapp ?? 0})` },
            { value: "instagram", label: `Instagram (${counts.instagram ?? 0})` },
            { value: "facebook", label: `Facebook (${counts.facebook ?? 0})` },
            { value: "email", label: `Email (${counts.email ?? 0})` },
          ]}
        />
        <div className="grow" />
        <div className="row" style={{ gap: 6 }}>
          {["whatsapp", "instagram", "facebook", "email"].map((ch) => (
            <span className="channel-chip" key={ch} title={t("conversations.notConnected")}>
              <Icon name={CHANNEL_ICON[ch]} size={12} />
              {t(`conversations.${ch}`)}
              <i style={{ width: 5, height: 5, borderRadius: 9, background: "var(--muted-2)", display: "inline-block" }} />
            </span>
          ))}
        </div>
      </div>

      {loading && !data ? (
        <Spinner label={t("common.loading")} />
      ) : (
        <div className="inbox">
          <div className="inbox-list">
            {(data?.rows ?? []).length === 0 ? <EmptyState icon="conversations" title={t("conversations.empty")} /> : null}
            {data?.rows.map((c: any) => (
              <div
                key={c.id}
                className={`inbox-item ${thread?.conversation?.id === c.id ? "active" : ""}`}
                onClick={() => navigate(`/conversations/${c.id}`)}
              >
                <Avatar name={c.contact_name || "—"} hue={c.assignee_hue ?? 265} size={34} />
                <div className="body">
                  <div className="top">
                    <strong>{c.contact_name || c.subject}</strong>
                    <time>{relTime(c.last_message_at, locale)}</time>
                  </div>
                  <p>{c.last_message_preview || c.subject}</p>
                  <div className="row" style={{ gap: 6, marginTop: 5 }}>
                    <span className="channel-chip" style={{ fontSize: 10, padding: "1px 6px" }}>
                      <Icon name={CHANNEL_ICON[c.channel] || "conversations"} size={11} />
                      {t(`conversations.${c.channel}`)}
                    </span>
                    {c.company_name ? <span style={{ fontSize: 10.5, color: "var(--muted-2)" }}>{c.company_name}</span> : null}
                    {c.unread > 0 ? <span className="unread" /> : null}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="thread">
            {!thread ? (
              <EmptyState icon="conversations" title={t("conversations.selectOne")} hint={t("conversations.selectHint")} />
            ) : (
              <>
                <div className="thread-head">
                  <Avatar name={thread.conversation.contact_name || "—"} hue={268} size={36} />
                  <div style={{ flex: 1 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <strong style={{ fontSize: 13.5 }}>{thread.conversation.contact_name}</strong>
                      <Pill tone="purple">{t(`conversations.${thread.conversation.channel}`)}</Pill>
                      <Pill tone={thread.conversation.status === "pending" ? "warn" : "soft"}>
                        {t(`conversations.status${thread.conversation.status[0].toUpperCase()}${thread.conversation.status.slice(1)}`)}
                      </Pill>
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 3 }}>
                      {thread.conversation.company_name || ""} · {thread.conversation.contact_email}
                    </div>
                  </div>
                  <Button size="sm" variant="secondary" icon="external" onClick={() => navigate("/contacts")}>
                    {t("conversations.openContact")}
                  </Button>
                  {can("delete_records") ? (
                    <IconButton
                      icon="trash"
                      label={t("common.delete")}
                      onClick={async () => {
                        try {
                          await api.del(`/api/conversations/${thread.conversation.id}`);
                          navigate("/conversations");
                          await load();
                          toast.push(t("common.saved"));
                        } catch (e: any) {
                          toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
                        }
                      }}
                    />
                  ) : null}
                </div>
                <div className="thread-body">
                  {thread.messages.map((m: any) => (
                    <div key={m.id} className={`bubble ${m.direction === "out" ? "bubble-out" : "bubble-in"}`}>
                      {m.body}
                      <time>
                        {m.author_name} · {relTime(m.sent_at, locale)}
                      </time>
                    </div>
                  ))}
                </div>
                <div className="thread-compose">
                  <div className="row">
                    <Textarea
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                      placeholder={t("conversations.reply")}
                      style={{ minHeight: 60 }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
                      }}
                    />
                    <Button variant="primary" icon="send" loading={sending} onClick={send} disabled={!can("edit_records")}>
                      {t("conversations.send")}
                    </Button>
                  </div>
                  <span className="compose-note">{t("conversations.savedNote")}</span>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title={t("conversations.newTitle")}
        footer={
          <>
            <Button onClick={() => setNewOpen(false)}>{t("common.cancel")}</Button>
            <Button variant="primary" onClick={create}>{t("common.create")}</Button>
          </>
        }
      >
        <Field label={t("contacts.contact")}>
          <Select
            value={newForm.contact_id || ""}
            onChange={(e) => setNewForm({ ...newForm, contact_id: e.target.value })}
            options={[{ value: "", label: t("common.none") }, ...contacts.map((c: any) => ({ value: c.id, label: `${c.name}${c.company_name ? ` · ${c.company_name}` : ""}` }))]}
          />
        </Field>
        <Field label={t("conversations.channel")}>
          <Select
            value={newForm.channel}
            onChange={(e) => setNewForm({ ...newForm, channel: e.target.value })}
            options={["whatsapp", "instagram", "facebook", "email"].map((c) => ({ value: c, label: t(`conversations.${c}`) }))}
          />
        </Field>
        <Field label={t("conversations.subject")}>
          <Input value={newForm.subject || ""} onChange={(e) => setNewForm({ ...newForm, subject: e.target.value })} />
        </Field>
      </Modal>
    </>
  );
}
