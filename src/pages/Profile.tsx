import React, { useEffect, useState } from "react";
import { api, fmtDate, money, num, relTime } from "../api";
import { useApp } from "../App";
import { Avatar, Button, Field, Icon, Input, Pill, Spinner, useToast } from "../ui";

export default function Profile() {
  const { t, locale, currency, boot, refresh } = useApp();
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [pw, setPw] = useState({ next: "", confirm: "" });
  const [details, setDetails] = useState<any>({});
  const [editingDetails, setEditingDetails] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get<any>("/api/profile");
      setData(res);
      setDetails({ name: res.me.name, name_ar: res.me.name_ar || "", title: res.me.title || "", phone: res.me.phone || "" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading || !data) return <Spinner label={t("common.loading")} />;

  const { me, team, manager, stats, deals, activity, tasks } = data;
  const attainment = stats.attainment ?? 0;

  const saveDetails = async () => {
    try {
      await api.patch("/api/me", details);
      setEditingDetails(false);
      await load();
      await refresh();
      toast.push(t("common.saved"));
    } catch {
      toast.push(t("error.generic"), "error");
    }
  };

  const changePassword = async () => {
    if (pw.next.length < 8) return toast.push(t("common.password"), "error");
    if (pw.next !== pw.confirm) return toast.push(t("profile.passwordMismatch"), "error");
    try {
      await api.patch("/api/me", { password: pw.next });
      setPw({ next: "", confirm: "" });
      toast.push(t("profile.passwordChanged"));
    } catch {
      toast.push(t("error.generic"), "error");
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("profile.title")}</h1>
          <p className="page-sub">{t("profile.subtitle")}</p>
        </div>
        <div className="page-actions">
          <Button icon="edit" onClick={() => setEditingDetails((v) => !v)}>
            {editingDetails ? t("common.cancel") : t("profile.editDetails")}
          </Button>
        </div>
      </div>

      <div className="profile-hero">
        <Avatar name={me.name} hue={me.hue} size={64} />
        <div style={{ flex: 1 }}>
          <h2>{locale === "ar" && me.name_ar ? me.name_ar : me.name}</h2>
          <p className="small muted" style={{ marginTop: 4 }}>
            {locale === "ar" && me.title_ar ? me.title_ar : me.title} · {me.email}
          </p>
          <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <Pill tone="purple">{t(`staff.${me.role}`)}</Pill>
            <Pill tone="soft">
              <Icon name="users" size={12} /> {team?.name || t("profile.noTeam")}
            </Pill>
            <Pill tone="neutral">
              <Icon name="leads" size={12} /> {manager ? manager.name : t("profile.noManager")}
            </Pill>
          </div>
        </div>
        <div className="ring" style={{ ["--v" as any]: Math.min(100, attainment) }} data-label={`${attainment}%`} />
      </div>

      {editingDetails ? (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="form-grid">
            <Field label={t("common.name")}>
              <Input value={details.name} onChange={(e) => setDetails({ ...details, name: e.target.value })} />
            </Field>
            <Field label={`${t("common.name")} (AR)`}>
              <Input value={details.name_ar} onChange={(e) => setDetails({ ...details, name_ar: e.target.value })} />
            </Field>
            <Field label={t("contacts.jobTitle")}>
              <Input value={details.title} onChange={(e) => setDetails({ ...details, title: e.target.value })} />
            </Field>
            <Field label={t("common.phone")}>
              <Input value={details.phone} onChange={(e) => setDetails({ ...details, phone: e.target.value })} />
            </Field>
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            <Button variant="primary" onClick={saveDetails}>
              {t("profile.saveDetails")}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="cards" style={{ gridTemplateColumns: "repeat(4, 1fr)", marginTop: 14 }}>
        {[
          { label: t("profile.quota"), value: money(me.quota_monthly, currency, locale) },
          { label: t("profile.won"), value: money(stats.won_value, currency, locale) },
          { label: t("profile.pipeline"), value: money(stats.pipeline_value, currency, locale) },
          { label: t("profile.contacts"), value: num(stats.contacts_owned, locale) },
        ].map((k) => (
          <div className="card" key={k.label}>
            <div className="stat-label">{k.label}</div>
            <div className="stat-value">{k.value}</div>
          </div>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr", gap: 14, marginTop: 14 }}>
        <div className="card">
          <div className="card-head">
            <div className="card-title">{t("profile.myDeals")}</div>
            <span className="small muted">
              {stats.open_deals} {t("pipeline.deals")}
            </span>
          </div>
          <div className="stack" style={{ gap: 0 }}>
            {deals.length === 0 ? <p className="small muted">{t("common.noResults")}</p> : null}
            {deals.map((d: any) => (
              <div key={d.id} className="spread" style={{ padding: "9px 0", borderBottom: "1px solid var(--line)" }}>
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>{d.title}</div>
                  <div className="small muted">{d.company_name || "—"}</div>
                </div>
                <div style={{ textAlign: "end" }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>{money(d.value, d.currency || currency, locale)}</div>
                  <div className="small muted">{t(`pipeline.${d.stage_id}`) !== `pipeline.${d.stage_id}` ? t(`pipeline.${d.stage_id}`) : d.stage_id}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="card-title">{t("profile.myTasks")}</div>
            <span className="small muted">
              {stats.tasks_open} {t("tasks.openCount")}
            </span>
          </div>
          <div className="stack" style={{ gap: 10 }}>
            {tasks.length === 0 ? <p className="small muted">{t("tasks.empty")}</p> : null}
            {tasks.map((task: any) => (
              <div key={task.id} className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                <span style={{ width: 14, height: 14, borderRadius: 4, border: "1.5px solid var(--line-strong)", marginTop: 2 }} />
                <div>
                  <div style={{ fontSize: 12.5 }}>{task.title}</div>
                  <div className="small muted">{fmtDate(task.due_date, locale, { day: "numeric", month: "short" })}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginTop: 14 }}>
        <div className="card">
          <div className="card-head">
            <div className="card-title">{t("profile.recent")}</div>
          </div>
          <div className="stack" style={{ gap: 11 }}>
            {activity.length === 0 ? <p className="small muted">{t("overview.noActivity")}</p> : null}
            {activity.map((a: any) => (
              <div key={a.id} className="row" style={{ gap: 9, alignItems: "flex-start" }}>
                <Avatar name={a.actor_name || me.name} hue={a.actor_hue ?? me.hue} size={24} />
                <div>
                  <div style={{ fontSize: 12.5 }}>{a.subject}</div>
                  <div className="small muted">{relTime(a.created_at, locale)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="card-title">{t("profile.changePassword")}</div>
          </div>
          <div className="stack">
            <Field label={t("profile.newPassword")}>
              <Input type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
            </Field>
            <Field label={t("profile.confirmPassword")}>
              <Input type="password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
            </Field>
            <Button variant="primary" onClick={changePassword} style={{ alignSelf: "flex-start" }}>
              {t("common.save")}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
