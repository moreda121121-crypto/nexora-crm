import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { api } from "./api";
import { useApp } from "./App";
import { Button, Field, Icon, Input, Pill, useToast } from "./ui";

export default function Security() {
  const { t } = useApp();
  const toast = useToast();
  const [status, setStatus] = useState<{ enabled: boolean; recovery_codes_left: number; scan_enabled?: boolean } | null>(null);
  const [secret, setSecret] = useState("");
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [sessions, setSessions] = useState<any[]>([]);
  const [vtKey, setVtKey] = useState("");

  const load = async () => {
    try {
      const [s, list] = await Promise.all([api.get<any>("/api/2fa"), api.get<any>("/api/sessions")]);
      setStatus(s);
      setSessions(list.rows || []);
    } catch {
      setStatus({ enabled: false, recovery_codes_left: 0 });
    }
  };

  useEffect(() => { load(); }, []);

  const start = async () => {
    setBusy("start");
    try {
      const res = await api.post<any>("/api/2fa/start", {});
      setSecret(res.secret);
      setQr(await QRCode.toDataURL(res.otpauth, { margin: 1, width: 190 }));
    } catch {
      toast.push(t("error.generic"), "error");
    } finally {
      setBusy("");
    }
  };

  const enable = async () => {
    setBusy("enable");
    try {
      const res = await api.post<any>("/api/2fa/enable", { code });
      setCodes(res.recovery_codes || []);
      setSecret("");
      setQr("");
      setCode("");
      toast.push(t("security.enabled"));
      await load();
    } catch (e: any) {
      toast.push(e?.code === "invalid_code" ? t("security.badCode") : t("error.generic"), "error");
    } finally {
      setBusy("");
    }
  };

  const disable = async () => {
    setBusy("disable");
    try {
      await api.post("/api/2fa/disable", { password, code });
      setPassword("");
      setCode("");
      setCodes([]);
      toast.push(t("security.disabled"));
      await load();
    } catch (e: any) {
      toast.push(e?.code === "invalid_code" || e?.status === 401 ? t("security.badCode") : t("error.generic"), "error");
    } finally {
      setBusy("");
    }
  };

  const revokeAll = async () => {
    setBusy("revoke");
    try {
      await api.post("/api/sessions/revoke", { all: true });
      toast.push(t("security.signedOutOthers"));
      await load();
    } catch {
      toast.push(t("error.generic"), "error");
    } finally {
      setBusy("");
    }
  };

  const revokeOne = async (id: string) => {
    setBusy(id);
    try {
      await api.post("/api/sessions/revoke", { id });
      await load();
    } catch {
      toast.push(t("error.generic"), "error");
    } finally {
      setBusy("");
    }
  };

  const saveScanKey = async () => {
    setBusy("vt");
    try {
      await api.patch("/api/settings", { virustotal_key: vtKey.trim() });
      setVtKey("");
      toast.push(t("security.scanSaved"));
      await load();
    } catch {
      toast.push(t("error.generic"), "error");
    } finally {
      setBusy("");
    }
  };

  const device = (ua: string) => {
    if (!ua) return t("security.unknownDevice");
    const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /Firefox\//.test(ua) ? "Firefox" : "Browser";
    const os = /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
    return os ? `${browser} · ${os}` : browser;
  };

  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="card-head">
        <div>
          <div className="card-title">{t("security.title")}</div>
          <div className="card-sub">{t("security.subtitle")}</div>
        </div>
        <Pill tone={status?.enabled ? "success" : "soft"}>
          {status?.enabled ? t("security.on") : t("security.off")}
        </Pill>
      </div>

      {status?.enabled ? (
        <div className="stack" style={{ gap: 12 }}>
          <p className="small muted">
            {t("security.enabledNote")} · {status.recovery_codes_left} {t("security.codesLeft")}
          </p>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Field label={t("common.password")}>
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            </Field>
            <Field label={t("security.code")}>
              <Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" placeholder="123456" />
            </Field>
            <Button icon="lock" loading={busy === "disable"} onClick={disable} style={{ alignSelf: "flex-end" }}>
              {t("security.disable")}
            </Button>
          </div>
        </div>
      ) : qr ? (
        <div className="row" style={{ gap: 20, alignItems: "flex-start", flexWrap: "wrap" }}>
          <img src={qr} alt="TOTP QR" width={190} height={190} style={{ borderRadius: 12, background: "#fff", padding: 8 }} />
          <div className="stack" style={{ gap: 10, minWidth: 260 }}>
            <div className="small muted">{t("security.scanHint")}</div>
            <code style={{ fontSize: 13, letterSpacing: "0.08em" }}>{secret}</code>
            <Field label={t("security.code")}>
              <Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" placeholder="123456" autoFocus />
            </Field>
            <Button variant="primary" icon="check" loading={busy === "enable"} onClick={enable}>
              {t("security.enable")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="row" style={{ gap: 12, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
          <p className="small muted" style={{ margin: 0, maxWidth: 520 }}>{t("security.intro")}</p>
          <Button icon="lock" loading={busy === "start"} onClick={start}>{t("security.enable")}</Button>
        </div>
      )}

      {codes.length ? (
        <div className="card" style={{ marginTop: 14, background: "var(--surface-2)" }}>
          <div className="card-title" style={{ fontSize: 14 }}>{t("security.recoveryTitle")}</div>
          <p className="small muted">{t("security.recoveryHint")}</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", gap: 8 }}>
            {codes.map((c) => (
              <code key={c} style={{ fontSize: 13 }}>{c}</code>
            ))}
          </div>
        </div>
      ) : null}

      <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
        <div className="card-title" style={{ fontSize: 14 }}>{t("security.uploads")}</div>
        <p className="small muted" style={{ maxWidth: 560 }}>{t("security.uploadsHint")}</p>
        <div className="row" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
          <Field label={t("security.scanKey")}>
            <Input
              type="password"
              value={vtKey}
              onChange={(e) => setVtKey(e.target.value)}
              placeholder={status?.scan_enabled ? t("security.scanOn") : t("security.scanOff")}
              autoComplete="off"
            />
          </Field>
          <Button icon="key" loading={busy === "vt"} onClick={saveScanKey}>{t("security.save")}</Button>
        </div>
      </div>

      <div style={{ marginTop: 18 }}>
        <div className="spread" style={{ marginBottom: 8 }}>
          <div className="card-title" style={{ fontSize: 14 }}>{t("security.sessions")}</div>
          <Button icon="logout" variant="ghost" loading={busy === "revoke"} onClick={revokeAll}>
            {t("security.signOutOthers")}
          </Button>
        </div>
        <div className="stack" style={{ gap: 0 }}>
          {sessions.map((s) => (
            <div key={s.id} className="spread" style={{ padding: "8px 0", borderTop: "1px solid var(--line)", gap: 12 }}>
              <span className="small" style={{ display: "flex", gap: 8, alignItems: "center", minWidth: 0 }}>
                <Icon name="globe" size={14} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{device(s.user_agent)}</span>
                {s.current ? <Pill tone="soft">{t("security.thisDevice")}</Pill> : null}
              </span>
              <span className="small muted" style={{ display: "flex", gap: 12, alignItems: "center", whiteSpace: "nowrap" }}>
                <span>{s.ip || "—"}</span>
                <span>{new Date(s.last_seen_at || s.created_at).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                {!s.current ? (
                  <Button variant="ghost" loading={busy === s.id} onClick={() => revokeOne(s.id)}>{t("security.signOut")}</Button>
                ) : null}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
