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
  const [ticket, setTicket] = useState("");
  const [code, setCode] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "setup") {
        await api.post("/api/auth/setup", { name, email, password, workspaceName });
      } else if (ticket) {
        await api.post("/api/auth/2fa", { ticket, code });
      } else {
        const res = await api.post<any>("/api/auth/login", { email, password });
        if (res?.twofa) {
          setTicket(res.ticket);
          setBusy(false);
          return;
        }
      }
      onDone();
    } catch (err: any) {
      if (err?.code === "invalid_code" || err?.code === "ticket_expired") {
        setError(locale === "ar" ? "رمز التحقق غير صحيح" : "That verification code is not right");
      } else {
        setError(err?.status === 401 ? (locale === "ar" ? "رقم التليفون أو الإيميل أو كلمة المرور غير صحيحة" : "Phone, email or password is incorrect") : t("error.generic"));
      }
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
        {/* The two-panel layout is desktop only; on a phone the form used to
            float on the background with nothing above it. This is the same
            brand block the sidebar carries, so the first screen he shows a
            customer looks like the product and not a bare form. */}
        <div className="auth-mobile-brand">
          <Logo size={44} />
          <div>
            <span className="brand-word">NEXORA</span>
            <span className="brand-sub">{t("brand.tagline")}</span>
          </div>
        </div>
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
            <Field label={locale === "ar" ? "الاسم أو رقم التليفون أو الإيميل" : "Name, phone number or email"}>
              <Input
                type="text"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="username"
                placeholder="01112345678"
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
            {ticket ? (
              <Field label={t("auth.twoFactorCode")}>
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  required
                  autoFocus
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                />
                <div className="small muted" style={{ marginTop: 6 }}>{t("auth.twoFactorHint")}</div>
              </Field>
            ) : null}
            {error ? <div className="auth-error">{error}</div> : null}
            <Button variant="primary" type="submit" loading={busy} style={{ width: "100%", height: 42 }}>
              {mode === "setup" ? t("auth.createAccount") : busy ? t("auth.signingIn") : t("common.signIn")}
            </Button>
          </form>

        </div>
      </div>
    </div>
  );
}
