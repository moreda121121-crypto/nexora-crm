import React, { useEffect, useState } from "react";
import { api, fmtDate, fmtTime, money, num, relTime } from "../api";
import { useApp } from "../App";
import { Avatar, Button, Icon, Pill, Spinner } from "../ui";


function OverviewSkeleton({ t, name }: { t: (k: string) => string; name: string }) {
  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{name}</h1>
          <p className="page-sub">
            <span className="sk sk-line" style={{ width: 220 }} />
          </p>
        </div>
        <div className="page-actions">
          <span className="sk sk-btn" />
          <span className="sk sk-btn" />
        </div>
      </div>
      <div className="kpi-strip">
        {Array.from({ length: 6 }).map((_, i) => (
          <div className="kpi" key={i}>
            <span className="sk sk-icon" />
            <div style={{ flex: 1 }}>
              <span className="sk sk-line" style={{ width: "55%" }} />
              <span className="sk sk-line sk-lg" style={{ width: "80%" }} />
            </div>
          </div>
        ))}
      </div>
      <div className="grid-2">
        <div className="card">
          <span className="sk sk-line" style={{ width: 140 }} />
          <span className="sk sk-block" style={{ height: 160, marginTop: 16 }} />
        </div>
        <div className="card">
          <span className="sk sk-line" style={{ width: 120 }} />
          <span className="sk sk-block" style={{ height: 160, marginTop: 16 }} />
        </div>
      </div>
      <p className="sk-caption">{t("common.loading")}</p>
    </>
  );
}

export default function Overview({ navigate }: { navigate: (p: string) => void }) {
  const { t, locale, currency, boot, can, navigate } = useApp();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get<any>("/api/overview")
      .then(setData)
      .finally(() => setLoading(false));
  }, []);

  if (loading || !data) return <OverviewSkeleton t={t} name={boot.me.name.split(" ")[0]} />;

  const totals = data.totals;
  const hour = new Date().getHours();
  const greet = hour < 12 ? (locale === "ar" ? "صباح الخير" : "Good morning") : hour < 18 ? (locale === "ar" ? "مساء الخير" : "Good afternoon") : (locale === "ar" ? "مساء الخير" : "Good evening");
  const maxStage = Math.max(1, ...data.pipeline.map((p: any) => p.value));
  const trend = data.trend as any[];
  const maxTrend = Math.max(1, ...trend.map((p) => p.contacts));
  const points = trend
    .map((p, i) => {
      const x = trend.length === 1 ? 0 : (i / (trend.length - 1)) * 100;
      const y = 100 - (p.contacts / maxTrend) * 78 - 10;
      return `${x},${y}`;
    })
    .join(" ");

  const kpis = [
    { label: t("overview.pipelineValue"), value: money(totals.open_pipeline, currency, locale), icon: "pipeline" },
    { label: t("overview.wonThisMonth"), value: money(totals.won_month, currency, locale), icon: "trend" },
    { label: t("overview.customers"), value: num(totals.customers, locale), icon: "contacts" },
    { label: t("overview.winRate"), value: `${totals.win_rate}%`, icon: "checkCircle" },
    { label: t("overview.revenuePaid"), value: money(totals.revenue_paid, currency, locale), icon: "invoices" },
    { label: t("overview.outstanding"), value: money(totals.revenue_outstanding, currency, locale), icon: "clock" },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">
            {greet}, {boot.me.name.split(" ")[0]}
          </h1>
          <p className="page-sub">
            {fmtDate(new Date().toISOString(), locale, { weekday: "long", day: "numeric", month: "long" })} ·{" "}
            {totals.open_conversations} {locale === "ar" ? "محادثة مفتوحة" : "open conversations"} · {totals.tasks_open}{" "}
            {locale === "ar" ? "مهمة مفتوحة" : "open tasks"}
          </p>
        </div>
        <div className="page-actions">
          <Button icon="plus" variant="secondary" onClick={() => navigate("/contacts")}>
            {t("contacts.addContact")}
          </Button>
          <Button icon="pipeline" variant="primary" onClick={() => navigate("/pipeline")}>
            {t("pipeline.add")}
          </Button>
        </div>
      </div>

      {/* The first thing an admin should see is the door to the people screen:
          who can sign in, and at what level. */}
      {can("manage_staff") ? (
        <button className="admin-cta" onClick={() => navigate("/users")}>
          <span className="admin-cta-icon">
            <Icon name="users" size={20} />
          </span>
          <span className="admin-cta-body">
            <strong>{t("users.title")}</strong>
            <span>{t("users.subtitle")}</span>
          </span>
          <span className="admin-cta-go">
            {t("users.add")} <Icon name="chevronLeft" size={14} />
          </span>
        </button>
      ) : null}

      <div className="cards cards-3">
        {kpis.map((k) => (
          <div className="card" key={k.label}>
            <div className="spread" style={{ marginBottom: 10 }}>
              <span className="stat-label">{k.label}</span>
              <span className="empty-icon" style={{ width: 30, height: 30, borderRadius: 9, marginBottom: 0 }}>
                <Icon name={k.icon} size={15} />
              </span>
            </div>
            <div className="stat-value">{k.value}</div>
          </div>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1.35fr 1fr", gap: 14, marginTop: 14 }}>
        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">{t("overview.pipelineSnapshot")}</div>
              <div className="card-sub">{money(totals.open_pipeline, currency, locale)}</div>
            </div>
            <Button size="sm" variant="ghost" iconAfter="arrowRight" onClick={() => navigate("/pipeline")}>
              {t("overview.viewAll")}
            </Button>
          </div>
          <div className="stack" style={{ gap: 14 }}>
            {data.pipeline
              .filter((p: any) => p.key !== "lost")
              .map((p: any) => (
                <div key={p.key}>
                  <div className="spread" style={{ marginBottom: 6, fontSize: 12.5 }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                      <i style={{ width: 7, height: 7, borderRadius: 99, background: p.color, display: "inline-block" }} />
                      {locale === "ar" ? p.name_ar : p.name_en}
                      <em style={{ fontStyle: "normal", color: "var(--muted-2)", fontSize: 11 }}>
                        {p.count} {t("overview.dealCount")}
                      </em>
                    </span>
                    <strong style={{ fontVariantNumeric: "tabular-nums", fontSize: 12.5 }}>{money(p.value, currency, locale)}</strong>
                  </div>
                  <div style={{ height: 7, background: "var(--surface-3)", borderRadius: 99, overflow: "hidden" }}>
                    <div
                      style={{
                        width: `${Math.max(2, (p.value / maxStage) * 100)}%`,
                        height: "100%",
                        background: p.color,
                        borderRadius: 99,
                        transition: "width .6s cubic-bezier(.22,.8,.2,1)",
                      }}
                    />
                  </div>
                </div>
              ))}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">{t("overview.newContacts")}</div>
              <div className="card-sub">{t("overview.last6")}</div>
            </div>
            <span className="pill pill-purple">{num(totals.contacts, locale)}</span>
          </div>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ width: "100%", height: 110 }}>
            <defs>
              <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#6d3bf5" stopOpacity="0.28" />
                <stop offset="1" stopColor="#6d3bf5" stopOpacity="0" />
              </linearGradient>
            </defs>
            {trend.length > 1 ? (
              <>
                <polyline points={points} fill="none" stroke="#6d3bf5" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
                <polygon points={`0,100 ${points} 100,100`} fill="url(#area)" />
              </>
            ) : null}
          </svg>
          <div className="row" style={{ justifyContent: "space-between", marginTop: 8 }}>
            {trend.map((p: any) => (
              <div key={p.month} style={{ textAlign: "center", flex: 1 }}>
                <div style={{ fontSize: 11, color: "var(--muted-2)" }}>
                  {new Date(`${p.month}-01T00:00:00Z`).toLocaleDateString(locale === "ar" ? "ar-EG" : "en-GB", { month: "short" })}
                </div>
                <div style={{ fontSize: 11.5, fontWeight: 600 }}>{p.contacts}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1.1fr", gap: 14, marginTop: 14 }}>
        <div className="card">
          <div className="card-head">
            <div className="card-title">{t("overview.dueToday")}</div>
            <Button size="sm" variant="ghost" onClick={() => navigate("/tasks")}>
              {t("overview.viewAll")}
            </Button>
          </div>
          <div className="stack" style={{ gap: 8 }}>
            {data.tasks.length === 0 ? <p className="small muted">{t("overview.noTasks")}</p> : null}
            {data.tasks.map((task: any) => (
              <div key={task.id} className="row" style={{ alignItems: "flex-start", gap: 9 }}>
                <span
                  style={{
                    width: 15,
                    height: 15,
                    borderRadius: 4,
                    border: "1.5px solid var(--line-strong)",
                    marginTop: 2,
                    flex: "none",
                  }}
                />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, lineHeight: 1.35 }}>{task.title}</div>
                  <div style={{ fontSize: 11, color: "var(--muted-2)", marginTop: 2 }}>
                    {task.contact_name || "—"} · {fmtDate(task.due_date, locale, { day: "numeric", month: "short" })}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="card-title">{t("overview.upcoming")}</div>
            <Button size="sm" variant="ghost" onClick={() => navigate("/calendar")}>
              {t("overview.viewAll")}
            </Button>
          </div>
          <div className="stack" style={{ gap: 10 }}>
            {data.events.length === 0 ? <p className="small muted">{t("overview.noEvents")}</p> : null}
            {data.events.map((ev: any) => (
              <div key={ev.id} className="row" style={{ gap: 10, alignItems: "flex-start" }}>
                <div
                  style={{
                    width: 42,
                    flex: "none",
                    textAlign: "center",
                    background: "var(--surface-2)",
                    borderRadius: 8,
                    padding: "5px 0",
                  }}
                >
                  <div style={{ fontSize: 9.5, textTransform: "uppercase", color: "var(--muted-2)", letterSpacing: ".06em" }}>
                    {new Date(ev.start_at).toLocaleDateString(locale === "ar" ? "ar-EG" : "en-GB", { month: "short" })}
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>{new Date(ev.start_at).getDate()}</div>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, lineHeight: 1.35 }}>{ev.title}</div>
                  <div style={{ fontSize: 11, color: "var(--muted-2)", marginTop: 2 }}>
                    {fmtTime(ev.start_at, locale)} · {ev.location || ev.contact_name || ""}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="card-title">{t("overview.recentActivity")}</div>
          </div>
          <div className="stack" style={{ gap: 12 }}>
            {data.activity.length === 0 ? <p className="small muted">{t("overview.noActivity")}</p> : null}
            {data.activity.map((a: any) => (
              <div key={a.id} className="row" style={{ gap: 9, alignItems: "flex-start" }}>
                <Avatar name={a.actor_name || "NEXORA"} hue={a.actor_hue ?? 265} size={24} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, lineHeight: 1.35 }}>
                    <strong style={{ fontWeight: 600 }}>{a.actor_name || "NEXORA"}</strong> {a.subject}
                  </div>
                  <div style={{ fontSize: 10.5, color: "var(--muted-2)", marginTop: 2 }}>{relTime(a.created_at, locale)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
