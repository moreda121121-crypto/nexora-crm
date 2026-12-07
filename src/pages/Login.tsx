import React, { useState } from "react";
import { api } from "../api";
import { useApp } from "../App";
import { translate, type Locale } from "../i18n";
import { Button, Field, Icon, Input, Logo } from "../ui";

export default function Login({ mode, onDone }: { mode: "setup" | "login"; onDone: () => void }) {
  const locale: Locale = (localStorage.getItem("nx_locale") as Locale) || "en";
  const t = (k: string) => translate(locale, k);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("NEXORA CRM");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "setup") {
        await api.post("/api/auth/setup", { name, email, password, workspaceName });
      } else {
        await api.post("/api/auth/login", { email, password });
      }
      onDone();
    } catch (err: any) {
      setError(err?.status === 401 ? (locale === "ar" ? "بيانات الدخول غير صحيحة" : "Email or password is incorrect") : t("error.generic"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-side">
        <div className="row" style={{ gap: 12 }}>
          <Logo size={38} />
          <span style={{ letterSpacing: "0.22em", fontWeight: 700, fontSize: 14 }}>NEXORA</span>
        </div>
        <div>
          <h1>
            {locale === "ar"
              ? "مساحة عمل واحدة لكل عميل، وكل صفقة، وكل جنيه."
              : "One workspace for every customer, deal and pound."}
          </h1>
          <p>
            {locale === "ar"
              ? "خط مبيعات، صندوق محادثات، فواتير، طلبات من المواقع، وفريق بأدوار واضحة — كل ذلك في نظام واحد."
              : "Pipeline, inbox, invoices, website orders and a team with clear roles, in one system."}
          </p>
        </div>
        <div className="auth-features">
          {[
            { icon: "pipeline", en: "Drag-and-drop pipeline with real stage movement", ar: "خط مبيعات بالسحب والإفلات يتحرك فعلياً" },
            { icon: "conversations", en: "WhatsApp, Instagram and email in one thread per customer", ar: "واتساب وإنستجرام والبريد في سجل واحد لكل عميل" },
            { icon: "invoices", en: "Invoices that print ready for the customer", ar: "فواتير جاهزة للطباعة للعميل" },
            { icon: "orders", en: "Website orders landing straight in the CRM", ar: "طلبات الموقع تصل مباشرة إلى النظام" },
          ].map((f) => (
            <div className="auth-feature" key={f.icon}>
              <span>
                <Icon name={f.icon} size={14} />
              </span>
              {locale === "ar" ? f.ar : f.en}
            </div>
          ))}
        </div>
        <div style={{ fontSize: 11.5, color: "#8f83ad", position: "relative", zIndex: 1 }}>NEXORA · شريكك التقني</div>
      </div>

      <div className="auth-main">
        <div className="auth-card">
          <h2>{mode === "setup" ? t("auth.setupTitle") : t("auth.welcome")}</h2>
          <p className="sub">{mode === "setup" ? t("auth.setupSubtitle") : t("auth.subtitle")}</p>
          <form className="auth-form" onSubmit={submit}>
            {mode === "setup" ? (
              <>
                <Field label={t("auth.fullName")}>
                  <Input value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" />
                </Field>
                <Field label={t("auth.workspaceName")}>
                  <Input value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} required />
                </Field>
              </>
            ) : null}
            <Field label={t("common.emailAddress")}>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                placeholder="you@company.com"
              />
            </Field>
            <Field label={t("common.password")}>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete={mode === "setup" ? "new-password" : "current-password"}
                minLength={8}
              />
            </Field>
            {error ? <div className="auth-error">{error}</div> : null}
            <Button variant="primary" type="submit" loading={busy} style={{ width: "100%", height: 42 }}>
              {mode === "setup" ? t("auth.createAccount") : busy ? t("auth.signingIn") : t("common.signIn")}
            </Button>
          </form>

          {mode === "login" ? (
            <div className="auth-hint">
              <div style={{ marginBottom: 6 }}>{t("auth.demoHint")}</div>
              <div>
                {t("auth.demoOwner")}: <code>admin@nexora.demo</code> · <code>Nexora2026!</code>
              </div>
              <div>
                {t("auth.demoStaff")}: <code>salma.adel@example.com</code> · <code>NexoraDemo1</code>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
