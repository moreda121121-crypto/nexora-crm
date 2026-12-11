import React, { useEffect, useState } from "react";
import { api } from "../api";
import { useApp } from "../App";
import { Button, Field, Icon, Input, Pill, Select, Spinner, Textarea, useToast } from "../ui";
import Connections from "../Connections";
import Security from "../Security";

export default function Settings() {
  const { t, locale, setLocale, boot, can, refresh, navigate } = useApp();
  const toast = useToast();
  const [me, setMe] = useState<any>({ name: boot?.me?.name || "", email: boot?.me?.email || "", phone: boot?.me?.phone || "" });
  const [meSaving, setMeSaving] = useState(false);
  const saveMe = async () => {
    setMeSaving(true);
    try {
      await api.patch("/api/profile", { name: me.name, email: me.email, phone: me.phone });
      await refresh();
      toast.push(t("settings.saved"), "ok");
    } catch (e: any) {
      toast.push(e.code === "email_taken" ? t("staff.emailTaken") : t("error.generic"), "error");
    } finally {
      setMeSaving(false);
    }
  };
  const [settings, setSettings] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [snapshots, setSnapshots] = useState<any>(null);
  const [retention, setRetention] = useState("180");
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [integrations, setIntegrations] = useState<any>(null);
  const [auditRows, setAuditRows] = useState<any[]>([]);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get<any>("/api/settings");
      setSettings(res.settings);
      api.get<any>("/api/integrations").then(setIntegrations).catch(() => {});
      api.get<any>("/api/audit?limit=40").then((a) => setAuditRows(a.rows || [])).catch(() => {});
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    loadSnapshots();
  }, []);

  if (loading || !settings) return <Spinner label={t("common.loading")} />;

  const editable = can("manage_settings");
  // The app ships with the shop's printed logo, so the card shows what will
  // print even before anything is uploaded. "none" means no logo at all.
  const logoPreview = settings.receipt_logo === "none" ? "" : settings.receipt_logo || "/receipt-logo.png";
  const channelRows = [
    { key: "whatsapp", label: "WhatsApp Business", connected: !!integrations?.meta?.whatsapp?.has_token },
    { key: "instagram", label: "Instagram DMs", connected: !!integrations?.meta?.instagram?.has_token },
    { key: "facebook", label: "Facebook Messenger", connected: !!integrations?.meta?.facebook?.has_token },
    { key: "email", label: "Email sending", connected: !!integrations?.email?.configured },
    { key: "orders", label: "Website orders API", connected: true },
  ];

  const save = async () => {
    setSaving(true);
    try {
      await api.patch("/api/settings", { ...settings });
      // A language chosen here should take effect in this session, not only for the next visitor.
      if (settings.default_locale && settings.default_locale !== locale) setLocale(settings.default_locale as "ar" | "en");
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
      toast.push(t("settings.save"));
      window.location.reload();
    } catch (e: any) {
      toast.push(e.status === 409 ? "Demo data already loaded" : e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setDemoBusy(false);
    }
  };

  const reset = async () => {
    if (!window.confirm(t("settings.resetDemoConfirm"))) return;
    setDemoBusy(true);
    try {
      await api.post("/api/demo/reset");
      await refresh();
      toast.push(t("settings.save"));
      window.location.reload();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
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
      toast.push(t("settings.save"));
      window.location.reload();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setDemoBusy(false);
    }
  };

  async function loadSnapshots() {
    try {
      const res = await api.get<any>("/api/backups");
      setSnapshots(res);
      setRetention(String(res.retention_days || 180));
    } catch {
      setSnapshots({ rows: [] });
    }
  }

  const runBackup = async (kind: string) => {
    setBackupBusy(true);
    try {
      await api.post(`/api/backups/run?kind=${kind}`, {});
      toast.push(t("settings.backupRan"));
      await loadSnapshots();
    } catch {
      toast.push(t("error.generic"), "error");
    } finally {
      setBackupBusy(false);
    }
  };

  const restoreSnapshot = async (id: string) => {
    if (!window.confirm(t("settings.backupConfirm"))) return;
    setRestoreBusy(true);
    try {
      await api.post(`/api/backups/${id}/restore`, {});
      toast.push(t("settings.backupRestored"));
      window.location.reload();
    } catch {
      toast.push(t("settings.backupFailed"), "error");
    } finally {
      setRestoreBusy(false);
    }
  };

  const saveRetention = async () => {
    try {
      await api.patch("/api/settings", { audit_retention_days: retention });
      toast.push(t("settings.save"));
      await loadSnapshots();
    } catch {
      toast.push(t("error.generic"), "error");
    }
  };

  const exportBackup = async () => {
    setBackupBusy(true);
    try {
      const res = await fetch("/api/backup", { credentials: "same-origin" });
      if (!res.ok) throw new Error("export_failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `nexora-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.push(t("settings.backupDone"));
    } catch {
      toast.push(t("error.generic"), "error");
    } finally {
      setBackupBusy(false);
    }
  };

  const importBackup = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!window.confirm(t("settings.backupConfirm"))) return;
    setRestoreBusy(true);
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      const res = await api.post<any>("/api/restore", payload);
      toast.push(`${t("settings.backupRestored")} (${res.tables})`);
      await refresh();
      setSettings(null);
      window.location.reload();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("settings.backupFailed"), "error");
    } finally {
      setRestoreBusy(false);
    }
  };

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

      {/* His own login, not the workspace's. The address here is the account
          that can delete an invoice, so he can change it without a rebuild. */}
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-head">
          <div>
            <div className="card-title">{t("settings.myAccount")}</div>
            <div className="card-sub">{t("settings.myAccountHint")}</div>
          </div>
          <Icon name="users" size={16} />
        </div>
        <div className="form-grid">
          <Field label={t("common.name")}>
            <Input value={me.name || ""} onChange={(e) => setMe({ ...me, name: e.target.value })} />
          </Field>
          <Field label={t("common.email")}>
            <Input type="email" dir="ltr" value={me.email || ""} onChange={(e) => setMe({ ...me, email: e.target.value })} />
          </Field>
          <Field label={t("common.phone")}>
            <Input dir="ltr" value={me.phone || ""} onChange={(e) => setMe({ ...me, phone: e.target.value })} />
          </Field>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
          <Button icon="check" loading={meSaving} onClick={saveMe}>
            {t("common.save")}
          </Button>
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
              <>
                <Button variant="secondary" icon="refresh" loading={demoBusy} onClick={reset} disabled={!editable}>
                  {t("settings.resetDemo")}
                </Button>
                <Button variant="secondary" icon="trash" loading={demoBusy} onClick={clear} disabled={!editable} style={{ color: "var(--danger)" }}>
                  {t("settings.removeDemo")}
                </Button>
              </>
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
              <Input
                value={settings.storefront_whatsapp || ""}
                disabled={!editable}
                dir="ltr"
                onChange={(e) => setSettings({ ...settings, storefront_whatsapp: e.target.value })}
              />
            </Field>
            <Field label={t("settings.storefrontProducts")} hint={t("settings.storefrontProductsHint")} className="span-2">
              <div className="row" style={{ gap: 8 }}>
                <Button size="sm" icon="store" onClick={() => navigate("/products")}>
                  {t("products.openInventory")}
                </Button>
                <span className="small muted">{t("settings.storefrontProductsNote")}</span>
              </div>
            </Field>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <h3>{t("settings.receiptTitle")}</h3>
              <p className="small muted">{t("settings.receiptHint")}</p>
            </div>
          </div>
          <div className="form-grid">
            <Field label={t("settings.receiptLogo")} hint={t("settings.receiptLogoHint")} className="span-2">
              <div className="row" style={{ gap: 8, alignItems: "center" }}>
                {logoPreview ? (
                  <img src={logoPreview} alt="" style={{ height: 56, maxWidth: 140, objectFit: "contain", border: "1px solid var(--line)", borderRadius: 8, background: "#fff" }} />
                ) : null}
                <input
                  type="file"
                  accept="image/*"
                  disabled={!editable}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 200 * 1024) {
                      toast.push(t("settings.receiptLogoTooBig"), "error");
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => setSettings({ ...settings, receipt_logo: String(reader.result || "") });
                    reader.readAsDataURL(file);
                  }}
                />
                {logoPreview ? (
                  <Button size="sm" variant="ghost" icon="trash" onClick={() => setSettings({ ...settings, receipt_logo: "none" })}>
                    {t("settings.receiptLogoClear")}
                  </Button>
                ) : null}
                {settings.receipt_logo ? (
                  <Button size="sm" variant="ghost" onClick={() => setSettings({ ...settings, receipt_logo: "" })}>
                    {t("settings.receiptLogoDefault")}
                  </Button>
                ) : null}
              </div>
            </Field>
            <Field label={t("settings.receiptTitleAr")}>
              <Input value={settings.receipt_title_ar ?? "عمر أفندي"} disabled={!editable} onChange={(e) => setSettings({ ...settings, receipt_title_ar: e.target.value })} />
            </Field>
            <Field label={t("settings.receiptTitleEn")}>
              <Input value={settings.receipt_title_en ?? "OMAR EFFENDI QUALITY WEAR"} disabled={!editable} dir="ltr" onChange={(e) => setSettings({ ...settings, receipt_title_en: e.target.value })} />
            </Field>
            <Field label={t("settings.receiptCashier")}>
              <Input value={settings.receipt_cashier || ""} disabled={!editable} onChange={(e) => setSettings({ ...settings, receipt_cashier: e.target.value })} />
            </Field>
            <Field label={t("settings.receiptShift")}>
              <Input value={settings.receipt_shift || "1"} disabled={!editable} onChange={(e) => setSettings({ ...settings, receipt_shift: e.target.value })} />
            </Field>
            <Field label={t("settings.receiptShop")}>
              <Input value={settings.receipt_shop || ""} disabled={!editable} onChange={(e) => setSettings({ ...settings, receipt_shop: e.target.value })} />
            </Field>
            <Field label={t("settings.receiptPhone")}>
              <Input value={settings.receipt_phone || ""} disabled={!editable} dir="ltr" onChange={(e) => setSettings({ ...settings, receipt_phone: e.target.value })} />
            </Field>
            <Field label={t("settings.receiptShowName")} hint={t("settings.receiptShowNameHint")}>
              <Select
                value={settings.receipt_show_name === "1" ? "1" : "0"}
                disabled={!editable}
                options={[
                  { value: "0", label: t("settings.receiptShowNameOff") },
                  { value: "1", label: t("settings.receiptShowNameOn") },
                ]}
                onChange={(e) => setSettings({ ...settings, receipt_show_name: e.target.value })}
              />
            </Field>
            <Field label={t("settings.receiptShowNameEn")} hint={t("settings.receiptShowNameEnHint")}>
              <Select
                value={settings.receipt_show_name_en === "1" ? "1" : "0"}
                disabled={!editable}
                options={[
                  { value: "0", label: t("settings.receiptShowNameOff") },
                  { value: "1", label: t("settings.receiptShowNameOn") },
                ]}
                onChange={(e) => setSettings({ ...settings, receipt_show_name_en: e.target.value })}
              />
            </Field>
            <Field label={t("settings.taxRate")} hint={t("settings.taxRateHint")}>
              <Input
                type="number"
                min="0"
                value={settings.invoice_tax_rate ?? "0"}
                disabled={!editable}
                onChange={(e) => setSettings({ ...settings, invoice_tax_rate: e.target.value })}
              />
            </Field>
            <Field label={t("settings.receiptFooter")} className="span-2">
              <Textarea
                rows={3}
                value={settings.receipt_footer ?? "دروج الاول: شارع مؤسسة الزكاة امام كوبري ابروج\nDokkan Adam 01119072247"}
                disabled={!editable}
                onChange={(e) => setSettings({ ...settings, receipt_footer: e.target.value })}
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
            {channelRows.map((c) => (
              <div key={c.key} className="spread" style={{ padding: "9px 0", borderBottom: "1px solid var(--line)" }}>
                <span style={{ fontSize: 12.5 }}>{c.label}</span>
                <Pill tone={c.connected ? "ok" : "soft"}>
                  {c.connected ? t("conversations.connected") : t("conversations.notConnected")}
                </Pill>
              </div>
            ))}
          </div>
          <p className="small muted" style={{ marginTop: 12 }}>
            {t("settings.integrationsHint")}
          </p>
        </div>
      </div>

      <div style={{ marginTop: 14 }}>
        <Connections canEdit={editable} />
      </div>

      <Security />

      {boot.me?.role === "owner" ? (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="card-head">
            <div>
              <div className="card-title">{t("settings.backupTitle")}</div>
              <div className="card-sub">{t("settings.backupHint")}</div>
            </div>
            <Pill tone="soft">{t("settings.backupOwner")}</Pill>
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
            <Button icon="download" loading={backupBusy} onClick={exportBackup}>
              {t("settings.backupExport")}
            </Button>
            <label className="btn btn-secondary" style={{ cursor: "pointer" }}>
              <Icon name="upload" size={16} />
              <span>{restoreBusy ? t("settings.backupWorking") : t("settings.backupImport")}</span>
              <input
                type="file"
                accept="application/json,.json"
                style={{ display: "none" }}
                disabled={restoreBusy}
                onChange={importBackup}
              />
            </label>
          </div>
          <p className="small muted" style={{ marginTop: 12 }}>{t("settings.backupWarn")}</p>

          <div className="spread" style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
            <div>
              <div className="card-title" style={{ fontSize: 14 }}>{t("settings.snapshots")}</div>
              <div className="small muted">
                {t("settings.lastRun")}: {snapshots?.last_run ? new Date(snapshots.last_run).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : t("settings.never")}
                {snapshots?.last_status ? ` · ${snapshots.last_status}` : ""}
              </div>
              <div className="small muted">{t("settings.cronNote")}</div>
            </div>
            <Button icon="refresh" loading={backupBusy} onClick={() => runBackup("manual")}>{t("settings.runNow")}</Button>
          </div>

          {snapshots?.rows?.length ? (
            <div className="stack" style={{ gap: 0, marginTop: 10 }}>
              {snapshots.rows.map((row: any) => (
                <div key={row.id} className="spread" style={{ padding: "8px 0", borderTop: "1px solid var(--line)", gap: 12 }}>
                  <span className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <span className="audit-action">{row.kind}</span>
                    <span className="muted">{new Date(row.created_at).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                    <span className="muted">{Math.round(Number(row.size_bytes) / 1024)} KB</span>
                  </span>
                  <span style={{ display: "flex", gap: 6 }}>
                    <a className="btn btn-ghost btn-sm" href={`/api/backups/${row.id}`} download>
                      {t("settings.download")}
                    </a>
                    {row.kind !== "audit" ? (
                      <Button variant="ghost" loading={restoreBusy} onClick={() => restoreSnapshot(row.id)}>{t("settings.restore")}</Button>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="small muted" style={{ marginTop: 10 }}>{t("settings.noSnapshots")}</p>
          )}

          <div className="row" style={{ gap: 10, alignItems: "flex-end", marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--line)", flexWrap: "wrap" }}>
            <Field label={t("settings.retention")}>
              <Input value={retention} onChange={(e) => setRetention(e.target.value)} inputMode="numeric" style={{ width: 110 }} />
            </Field>
            <Button icon="check" onClick={saveRetention}>{t("settings.save")}</Button>
            <span className="small muted" style={{ paddingBottom: 8 }}>
              {t("settings.lastPrune")}: {snapshots?.last_prune ? new Date(snapshots.last_prune).toLocaleDateString() : t("settings.never")}
              {snapshots?.last_prune_status ? ` · ${snapshots.last_prune_status}` : ""}
            </span>
          </div>
        </div>
      ) : null}

      <div className="card" style={{ marginTop: 14 }}>
        <div className="card-head">
          <div>
            <div className="card-title">{t("settings.auditTitle")}</div>
            <div className="card-sub">{t("settings.auditHint")}</div>
          </div>
          <Pill tone="soft">{auditRows.length}</Pill>
        </div>
        {auditRows.length === 0 ? (
          <p className="small muted">{t("settings.auditEmpty")}</p>
        ) : (
          <div className="stack" style={{ gap: 0 }}>
            {auditRows.slice(0, 20).map((row) => (
              <div key={row.id} className="spread" style={{ padding: "7px 0", borderTop: "1px solid var(--line)", gap: 12 }}>
                <span className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <span className="audit-action">{row.action}</span>
                  <span className="muted">{row.summary}</span>
                </span>
                <span className="small muted" style={{ whiteSpace: "nowrap" }}>
                  {row.actor_name || "system"} · {new Date(row.created_at).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
