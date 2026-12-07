import React, { useEffect, useState } from "react";
import { api } from "./api";
import { Button, Field, Icon, Input, Pill, Select, useToast } from "./ui";
import { useApp } from "./App";

const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

export default function Connections({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const { t } = useApp();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [emailForm, setEmailForm] = useState({ provider: "none", from: "", from_name: "", api_key: "" });
  const [metaForm, setMetaForm] = useState({
    verify_token: "", wa_phone_id: "", wa_token: "", ig_id: "", ig_token: "",
    page_id: "", page_token: "", app_id: "", app_secret: "",
  });
  const [busy, setBusy] = useState("");
  const [testTo, setTestTo] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get<any>("/api/integrations");
      setData(res);
      setEmailForm((f) => ({
        ...f,
        provider: res.email.provider || "none",
        from: res.email.from || "",
        from_name: res.email.from_name || "",
      }));
      setMetaForm((f) => ({
        ...f,
        verify_token: res.meta.verify_token || "",
        wa_phone_id: res.meta.whatsapp?.phone_id || "",
        ig_id: res.meta.instagram?.ig_id || "",
        page_id: res.meta.facebook?.page_id || "",
        app_id: res.meta.app_id || "",
      }));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const saveEmail = async () => {
    setBusy("email");
    try {
      const res = await api.post<any>("/api/integrations/email", emailForm);
      setData((d: any) => ({ ...d, email: res }));
      setEmailForm((f) => ({ ...f, api_key: "" }));
      toast.push(res.configured ? t("conn.emailSaved") : t("conn.emailSavedPartial"));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("conn.saveFailed"), "error");
    } finally {
      setBusy("");
    }
  };

  const testEmail = async () => {
    setBusy("test");
    try {
      const res = await api.post<any>("/api/integrations/email/test", { to: testTo });
      toast.push(res.ok ? t("conn.testSent") : `${t("conn.testFailed")}: ${res.reason}`, res.ok ? "ok" : "error");
    } catch {
      toast.push(t("conn.testFailed"), "error");
    } finally {
      setBusy("");
    }
  };

  const saveMeta = async () => {
    setBusy("meta");
    try {
      const res = await api.post<any>("/api/integrations/meta", metaForm);
      setData((d: any) => ({ ...d, meta: res }));
      setMetaForm((f) => ({ ...f, wa_token: "", ig_token: "", page_token: "", app_secret: "" }));
      toast.push(t("conn.metaSaved"));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("conn.saveFailed"), "error");
    } finally {
      setBusy("");
    }
  };

  const webhookUrl = `${window.location.origin}/api/webhooks/meta`;

  if (loading || !data) {
    return (
      <div className="card">
        <div className="card-title">{t("conn.title")}</div>
        <div className="small muted" style={{ marginTop: 8 }}>{t("common.loading")}</div>
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="card">
        <div className="card-head">
          <div>
            <div className="card-title">{t("conn.emailTitle")}</div>
            <div className="card-sub">{t("conn.emailHint")}</div>
          </div>
          <Pill tone={data.email.configured ? "ok" : "warn"}>
            {data.email.configured ? `${t("conversations.connected")} · ${data.email.provider}` : t("conversations.notConnected")}
          </Pill>
        </div>
        <div className="form-grid">
          <Field label={t("conn.provider")}>
            <Select
              value={emailForm.provider}
              disabled={!canEdit}
              onChange={(e) => setEmailForm({ ...emailForm, provider: e.target.value })}
              options={[
                { value: "none", label: t("conn.off") },
                { value: "resend", label: "Resend (resend.com)" },
                { value: "postmark", label: "Postmark" },
              ]}
            />
          </Field>
          <Field label={t("conn.senderName")}>
            <Input
              value={emailForm.from_name}
              disabled={!canEdit}
              placeholder="NEXORA CRM"
              onChange={(e) => setEmailForm({ ...emailForm, from_name: e.target.value })}
            />
          </Field>
          <Field label={t("conn.senderEmail")} hint={t("conn.senderEmailHint")}>
            <Input
              value={emailForm.from}
              disabled={!canEdit}
              placeholder="invoices@yourdomain.com"
              onChange={(e) => setEmailForm({ ...emailForm, from: e.target.value })}
            />
          </Field>
          <Field label={t("conn.apiKey")} hint={data.email.has_key ? `${t("conn.savedKey")} (${data.email.key_hint})` : t("conn.apiKeyHint")}>
            <Input
              type="password"
              value={emailForm.api_key}
              disabled={!canEdit}
              placeholder={data.email.has_key ? "••••••••" : "re_…"}
              onChange={(e) => setEmailForm({ ...emailForm, api_key: e.target.value })}
            />
          </Field>
        </div>
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <Button variant="primary" icon="check" loading={busy === "email"} disabled={!canEdit} onClick={saveEmail}>
            {t("common.save")}
          </Button>
          <Input
            value={testTo}
            placeholder={t("conn.testTo")}
            style={{ maxWidth: 240 }}
            onChange={(e) => setTestTo(e.target.value)}
          />
          <Button icon="mail" loading={busy === "test"} disabled={!data.email.configured || !canEdit} onClick={testEmail}>
            {t("conn.sendTest")}
          </Button>
        </div>
        {!data.email.configured ? (
          <p className="small muted" style={{ marginTop: 10 }}>
            {t("conn.emailOffNote")}
          </p>
        ) : null}
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <div className="card-title">{t("conn.metaTitle")}</div>
            <div className="card-sub">{t("conn.metaHint")}</div>
          </div>
          <Pill tone={data.meta.configured ? "ok" : "warn"}>{data.meta.configured ? t("conn.webhookReady") : t("conversations.notConnected")}</Pill>
        </div>
        <div className="form-grid">
          <Field label={t("conn.webhookUrl")} hint={t("conn.webhookUrlHint")}>
            <div className="row" style={{ gap: 8 }}>
              <Input value={webhookUrl} readOnly />
              <Button
                size="sm"
                icon="copy"
                onClick={async () => toast.push((await copy(webhookUrl)) ? "Copied" : "Copy failed", "ok")}
              >
                {t("common.copy")}
              </Button>
            </div>
          </Field>
          <Field label={t("conn.verifyToken")} hint={t("conn.verifyTokenHint")}>
            <Input value={metaForm.verify_token} disabled={!canEdit} onChange={(e) => setMetaForm({ ...metaForm, verify_token: e.target.value })} />
          </Field>
          <Field label={t("conn.waPhoneId")}>
            <Input value={metaForm.wa_phone_id} disabled={!canEdit} onChange={(e) => setMetaForm({ ...metaForm, wa_phone_id: e.target.value })} />
          </Field>
          <Field label={t("conn.waToken")} hint={data.meta.whatsapp?.has_token ? t("conn.savedSecret") : ""}>
            <Input type="password" value={metaForm.wa_token} disabled={!canEdit} onChange={(e) => setMetaForm({ ...metaForm, wa_token: e.target.value })} />
          </Field>
          <Field label={t("conn.igId")}>
            <Input value={metaForm.ig_id} disabled={!canEdit} onChange={(e) => setMetaForm({ ...metaForm, ig_id: e.target.value })} />
          </Field>
          <Field label={t("conn.igToken")} hint={data.meta.instagram?.has_token ? t("conn.savedSecret") : ""}>
            <Input type="password" value={metaForm.ig_token} disabled={!canEdit} onChange={(e) => setMetaForm({ ...metaForm, ig_token: e.target.value })} />
          </Field>
          <Field label={t("conn.pageId")}>
            <Input value={metaForm.page_id} disabled={!canEdit} onChange={(e) => setMetaForm({ ...metaForm, page_id: e.target.value })} />
          </Field>
          <Field label={t("conn.pageToken")} hint={data.meta.facebook?.has_token ? t("conn.savedSecret") : ""}>
            <Input type="password" value={metaForm.page_token} disabled={!canEdit} onChange={(e) => setMetaForm({ ...metaForm, page_token: e.target.value })} />
          </Field>
          <Field label={t("conn.appId")}>
            <Input value={metaForm.app_id} disabled={!canEdit} onChange={(e) => setMetaForm({ ...metaForm, app_id: e.target.value })} />
          </Field>
          <Field label={t("conn.appSecret")}>
            <Input type="password" value={metaForm.app_secret} disabled={!canEdit} onChange={(e) => setMetaForm({ ...metaForm, app_secret: e.target.value })} />
          </Field>
        </div>
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <Button variant="primary" icon="check" loading={busy === "meta"} disabled={!canEdit} onClick={saveMeta}>
            {t("conn.saveCredentials")}
          </Button>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <div className="card-title">{t("conn.calendarTitle")}</div>
            <div className="card-sub">{t("conn.calendarHint")}</div>
          </div>
          <Button size="sm" icon="external" onClick={() => window.open(`/api/public/ics/${data.ics_token}`, "_blank")}>
            {t("conn.openFeed")}
          </Button>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Input readOnly value={`${window.location.origin}/api/public/ics/${data.ics_token}`} />
          <Button
            size="sm"
            icon="copy"
            onClick={async () => {
              const ok = await copy(`${window.location.origin}/api/public/ics/${data.ics_token}`);
              toast.push(ok ? t("conn.feedCopied") : t("conn.copyFailed"), "ok");
            }}
          >
            {t("common.copy")}
          </Button>
          <Button
            size="sm"
            icon="link"
            onClick={async () => {
              if (!window.confirm(t("conn.rotateConfirm"))) return;
              const res = await api.post<any>("/api/calendar/feed/rotate");
              setData((d: any) => ({ ...d, ics_token: res.token }));
              toast.push(t("conn.rotated"));
            }}
          >
            {t("conn.rotate")}
          </Button>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>
          {t("conn.calendarHow")}
        </p>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <div className="card-title">{t("conn.channelsTitle")}</div>
            <div className="card-sub">{t("conn.channelsHint")}</div>
          </div>
        </div>
        {data.channels?.length ? (
          <div className="stack" style={{ gap: 0 }}>
            {data.channels.map((c: any) => (
              <div key={c.id} className="spread" style={{ padding: "9px 0", borderTop: "1px solid var(--line)" }}>
                <span className="row" style={{ gap: 8, fontSize: 12.5 }}>
                  <Icon name={c.kind === "email" ? "mail" : c.kind} size={15} />
                  {c.name}
                  <em className="small muted" style={{ fontStyle: "normal" }}>{c.kind}</em>
                </span>
                <span className="row" style={{ gap: 8 }}>
                  <Pill tone={c.status === "connected" ? "ok" : "soft"}>{c.status}</Pill>
                  {canEdit ? (
                    <button
                      className="icon-btn"
                      aria-label="Remove channel"
                      onClick={async () => {
                        await api.del(`/api/channels/${c.id}`);
                        load();
                      }}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  ) : null}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="small muted">{t("conn.noChannels")}</p>
        )}
        {canEdit ? (
          <div className="row" style={{ gap: 8, marginTop: 12 }}>
            <AddChannel onAdded={load} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function AddChannel({ onAdded }: { onAdded: () => void }) {
  const toast = useToast();
  const { t } = useApp();
  const [kind, setKind] = useState("whatsapp");
  const [name, setName] = useState("");
  const [externalId, setExternalId] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <>
      <Select
        value={kind}
        onChange={(e) => setKind(e.target.value)}
        options={[
          { value: "whatsapp", label: "WhatsApp" },
          { value: "instagram", label: "Instagram" },
          { value: "facebook", label: "Messenger" },
          { value: "email", label: "Email" },
        ]}
        style={{ maxWidth: 150 }}
      />
      <Input value={name} placeholder={t("conn.channelName")} onChange={(e) => setName(e.target.value)} style={{ maxWidth: 200 }} />
      <Input value={externalId} placeholder={t("conn.channelId")} onChange={(e) => setExternalId(e.target.value)} style={{ maxWidth: 200 }} />
      <Button
        size="sm"
        icon="plus"
        loading={busy}
        onClick={async () => {
          if (!name.trim()) {
            toast.push(t("conn.nameRequired"), "error");
            return;
          }
          setBusy(true);
          try {
            await api.post("/api/channels", { kind, name, external_id: externalId });
            setName("");
            setExternalId("");
            onAdded();
          } catch {
            toast.push(t("conn.addFailed"), "error");
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("conn.addChannel")}
      </Button>
    </>
  );
}
