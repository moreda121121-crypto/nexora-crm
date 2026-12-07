import React, { useEffect, useState } from "react";
import { api } from "../api";
import { useApp } from "../App";
import { Button, Field, Icon, Input, Pill, Select, Spinner, Textarea, useToast } from "../ui";

export default function Settings() {
  const { t, locale, boot, can, refresh } = useApp();
  const toast = useToast();
  const [settings, setSettings] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [products, setProducts] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get<any>("/api/settings");
      setSettings(res.settings);
      const list = JSON.parse(res.settings.storefront_products || "[]");
      setProducts(list.map((p: any) => `${p.name} | ${p.price} | ${p.desc || ""}`).join("\n"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading || !settings) return <Spinner label={t("common.loading")} />;

  const editable = can("manage_settings");

  const save = async () => {
    setSaving(true);
    try {
      const parsed = products
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line, i) => {
          const [name, price, desc] = line.split("|").map((s) => s.trim());
          return { id: `p${i + 1}`, name, price: Number(price || 0), desc: desc || "" };
        });
      await api.patch("/api/settings", { ...settings, storefront_products: JSON.stringify(parsed) });
      toast.push(t("settings.saved"));
      await refresh();
      await load();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setSaving(false);
    }
  };

  const seed = async () => {
    setDemoBusy(true);
    try {
      await api.post("/api/demo/seed");
      await refresh();
      toast.push(t("common.saved"));
      window.location.reload();
    } catch (e: any) {
      toast.push(e.status === 409 ? "Demo data already loaded" : e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setDemoBusy(false);
    }
  };

  const clear = async () => {
    if (!window.confirm(t("settings.removeDemoConfirm"))) return;
    setDemoBusy(true);
    try {
      await api.del("/api/demo");
      await refresh();
      toast.push(t("common.saved"));
      window.location.reload();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setDemoBusy(false);
    }
  };

  const channels = [
    { key: "whatsapp", label: "WhatsApp Business", connected: false },
    { key: "instagram", label: "Instagram DMs", connected: false },
    { key: "facebook", label: "Facebook Messenger", connected: false },
    { key: "email", label: "Email (IMAP/SMTP)", connected: false },
    { key: "orders", label: "Website orders API", connected: true },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("settings.title")}</h1>
          <p className="page-sub">{t("settings.subtitle")}</p>
        </div>
        <div className="page-actions">
          {editable ? (
            <Button variant="primary" icon="check" loading={saving} onClick={save}>
              {t("common.save")}
            </Button>
          ) : (
            <Pill tone="warn">{t("settings.adminOnly")}</Pill>
          )}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr", gap: 14 }}>
        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">{t("settings.general")}</div>
              <div className="card-sub">{boot.settings.workspace_plan} plan</div>
            </div>
            <Icon name="settings" size={16} />
          </div>
          <div className="form-grid">
            <Field label={t("settings.workspaceName")}>
              <Input value={settings.workspace_name || ""} disabled={!editable} onChange={(e) => setSettings({ ...settings, workspace_name: e.target.value })} />
            </Field>
            <Field label={t("settings.plan")}>
              <Input value={settings.workspace_plan || ""} disabled={!editable} onChange={(e) => setSettings({ ...settings, workspace_plan: e.target.value })} />
            </Field>
            <Field label={t("settings.currency")}>
              <Select
                value={settings.currency}
                disabled={!editable}
                onChange={(e) => setSettings({ ...settings, currency: e.target.value })}
                options={["EGP", "AED", "SAR", "USD", "EUR"].map((c) => ({ value: c, label: c }))}
              />
            </Field>
            <Field label={t("settings.timezone")}>
              <Select
                value={settings.timezone}
                disabled={!editable}
                onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
                options={["Africa/Cairo", "Asia/Dubai", "Asia/Riyadh", "Europe/London", "UTC"].map((z) => ({ value: z, label: z }))}
              />
            </Field>
            <Field label={t("settings.defaultLanguage")}>
              <Select
                value={settings.default_locale}
                disabled={!editable}
                onChange={(e) => setSettings({ ...settings, default_locale: e.target.value })}
                options={[
                  { value: "en", label: "English" },
                  { value: "ar", label: "العربية" },
                ]}
              />
            </Field>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">{t("settings.demoData")}</div>
              <div className="card-sub">{t("settings.demoNote")}</div>
            </div>
          </div>
          <p className="small muted" style={{ marginBottom: 14 }}>
            {boot.demo.seeded ? t("settings.demoLoaded") : t("settings.demoEmpty")}
          </p>
          <div className="row" style={{ gap: 8 }}>
            {!boot.demo.seeded ? (
              <Button variant="primary" icon="download" loading={demoBusy} onClick={seed} disabled={!editable}>
                {t("settings.loadDemo")}
              </Button>
            ) : (
              <Button variant="secondary" icon="trash" loading={demoBusy} onClick={clear} disabled={!editable} style={{ color: "var(--danger)" }}>
                {t("settings.removeDemo")}
              </Button>
            )}
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr", gap: 14, marginTop: 14 }}>
        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">{t("settings.storefront")}</div>
              <div className="card-sub">{t("settings.storefrontNote")}</div>
            </div>
            <Button size="sm" variant="ghost" icon="external" onClick={() => window.open("/store", "_blank")}>
              /store
            </Button>
          </div>
          <div className="form-grid">
            <Field label={t("settings.storefrontName")}>
              <Input value={settings.storefront_name || ""} disabled={!editable} onChange={(e) => setSettings({ ...settings, storefront_name: e.target.value })} />
            </Field>
            <Field label={t("settings.storefrontTagline")}>
              <Input value={settings.storefront_tagline || ""} disabled={!editable} onChange={(e) => setSettings({ ...settings, storefront_tagline: e.target.value })} />
            </Field>
            <Field label={t("settings.storefrontAccent")}>
              <div className="row" style={{ gap: 8 }}>
                <input
                  type="color"
                  value={settings.storefront_accent || "#6D3BF5"}
                  disabled={!editable}
                  onChange={(e) => setSettings({ ...settings, storefront_accent: e.target.value })}
                  style={{ width: 40, height: 38, border: "1px solid var(--line-strong)", borderRadius: 9, background: "#fff" }}
                />
                <Input value={settings.storefront_accent || ""} disabled={!editable} onChange={(e) => setSettings({ ...settings, storefront_accent: e.target.value })} />
              </div>
            </Field>
            <Field label={t("settings.storefrontWhatsapp")}>
              <Input value={settings.storefront_whatsapp || ""} disabled={!editable} onChange={(e) => setSettings({ ...settings, storefront_whatsapp: e.target.value })} />
            </Field>
            <Field label={t("settings.storefrontProducts")} className="span-2">
              <Textarea
                value={products}
                disabled={!editable}
                onChange={(e) => setProducts(e.target.value)}
                style={{ minHeight: 96, fontFamily: "ui-monospace, monospace", fontSize: 11.5 }}
              />
            </Field>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">{t("settings.integrations")}</div>
              <div className="card-sub">{t("settings.integrationsHint")}</div>
            </div>
          </div>
          <div className="stack" style={{ gap: 0 }}>
            {channels.map((c) => (
              <div key={c.key} className="spread" style={{ padding: "9px 0", borderBottom: "1px solid var(--line)" }}>
                <span style={{ fontSize: 12.5 }}>{c.label}</span>
                <Pill tone={c.connected ? "ok" : "soft"}>
                  {c.connected ? t("conversations.connected") : t("conversations.notConnected")}
                </Pill>
              </div>
            ))}
          </div>
          <p className="small muted" style={{ marginTop: 12 }}>
            {t("conversations.channelsHint")}
          </p>
        </div>
      </div>
    </>
  );
}
