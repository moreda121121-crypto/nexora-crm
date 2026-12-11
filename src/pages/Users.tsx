import React, { useEffect, useState } from "react";
import { api, fmtDate } from "../api";
import { useApp } from "../App";
import { Button, ConfirmButton, Field, Icon, Input, Modal, Pill, Select, Spinner, useToast } from "../ui";

// المستخدمون والصلاحيات: the one screen that decides who is who. Three levels
// only, because a shop has three kinds of person in it, and the table at the
// bottom says out loud what each one can reach so nobody has to guess.
const ROLES = ["sales", "owner", "admin"] as const;
type Role = (typeof ROLES)[number];
const ROLE_TONE: Record<string, string> = { admin: "purple", owner: "ok", sales: "soft" };

// Screen by screen, in the same order as the menu.
const SCREENS: { key: string; admin: boolean; owner: boolean; sales: boolean }[] = [
  { key: "overview", admin: true, owner: true, sales: false },
  { key: "contacts", admin: true, owner: true, sales: true },
  { key: "pipeline", admin: true, owner: true, sales: false },
  { key: "conversations", admin: true, owner: true, sales: false },
  { key: "tasks", admin: true, owner: true, sales: false },
  { key: "calendar", admin: true, owner: true, sales: false },
  { key: "pos", admin: true, owner: true, sales: true },
  { key: "invoices", admin: true, owner: true, sales: true },
  { key: "purchases", admin: true, owner: true, sales: false },
  { key: "drawer", admin: true, owner: true, sales: true },
  { key: "orders", admin: true, owner: true, sales: false },
  { key: "products", admin: true, owner: true, sales: false },
  { key: "staff", admin: true, owner: true, sales: false },
  { key: "trash", admin: true, owner: true, sales: false },
  { key: "settings", admin: true, owner: true, sales: false },
  { key: "connections", admin: true, owner: false, sales: false },
  { key: "security", admin: true, owner: false, sales: false },
  { key: "backup", admin: true, owner: false, sales: false },
];

export default function Users() {
  const { t, locale, boot, can } = useApp();
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // A password is never shown back, so a reset is a field the admin types into
  // rather than a generated value on screen.
  const [reset, setReset] = useState<{ user: any; password: string } | null>(null);
  // Masked by default: nothing typed here is readable by whoever stands next to him.
  const [showPw, setShowPw] = useState(false);
  const [form, setForm] = useState<any>({ name: "", phone: "", password: "", role: "sales" });

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get<any>("/api/staff");
      setRows(res.users || []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const roleLabel = (r: string) =>
    r === "admin" ? t("users.roleAdmin") : r === "owner" ? t("users.roleOwner") : t("users.roleSales");

  const add = async () => {
    if (!form.name.trim()) return toast.push(t("users.nameRequired"), "error");
    // The phone is a contact field now: optional, but if it is typed it has to
    // be a real number.
    const digits = String(form.phone || "").replace(/[^0-9]/g, "");
    if (digits && (digits.length < 9 || digits.length > 15)) return toast.push(t("users.phoneInvalid"), "error");
    // The same rule the server enforces, checked before the request. The value is
    // used exactly as typed: never trimmed, never rewritten.
    const pw = String(form.password || "");
    if (pw.length < 10) return toast.push(t("users.passwordTooShort"), "error");
    if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) return toast.push(t("users.passwordWeak"), "error");
    setBusy(true);
    try {
      await api.post<any>("/api/staff", {
        name: form.name,
        phone: digits,
        role: form.role,
        password: form.password,
      });
      setOpen(false);
      setForm({ name: "", phone: "", password: "", role: "sales" });
      await load();
      toast.push(t("users.saved"), "ok");
    } catch (e: any) {
      const msg =
        e.code === "name_taken" ? t("users.nameTaken")
        : e.code === "phone_taken" ? t("users.phoneTaken")
        : e.code === "password_too_short" ? t("users.passwordHint")
        : t("error.generic");
      toast.push(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  const setRole = async (id: string, role: string) => {
    try {
      await api.patch(`/api/staff/${id}`, { role });
      await load();
      toast.push(t("users.roleChanged"), "ok");
    } catch {
      toast.push(t("error.generic"), "error");
    }
  };

  const toggleActive = async (row: any) => {
    try {
      await api.patch(`/api/staff/${row.id}`, { status: row.status === "active" ? "disabled" : "active" });
      await load();
    } catch {
      toast.push(t("error.generic"), "error");
    }
  };

  const saveReset = async () => {
    if (!reset) return;
    if (reset.password.length < 10) return toast.push(t("users.passwordTooShort"), "error");
    if (!/[a-zA-Z]/.test(reset.password) || !/[0-9]/.test(reset.password)) return toast.push(t("users.passwordWeak"), "error");
    setBusy(true);
    try {
      await api.patch(`/api/staff/${reset.user.id}`, { password: reset.password });
      setReset(null);
      toast.push(t("users.passwordReset"), "ok");
    } catch {
      toast.push(t("error.generic"), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("users.title")}</h1>
          <p className="page-sub">{t("users.subtitle")}</p>
        </div>
        <div className="page-actions">
          {can("manage_staff") ? (
            <Button icon="plus" variant="primary" onClick={() => setOpen(true)}>
              {t("users.add")}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="table-card">
        {loading ? (
          <Spinner label={t("common.loading")} />
        ) : (
          <table className="table table-stack">
            <thead>
              <tr>
                <th>{t("common.name")}</th>
                <th>{t("users.phone")}</th>
                <th>{t("users.role")}</th>
                <th>{t("common.status")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div className="cell-name">
                      <strong>{row.name}</strong>
                      <span>{row.title || ""}</span>
                    </div>
                  </td>
                  <td className="cell-muted" data-label={row.phone ? t("users.phone") : t("common.email")} dir="ltr">{row.phone || (String(row.email || "").includes("@local.invalid") ? "—" : row.email)}</td>
                  <td data-label={t("users.role")}>
                    {can("manage_staff") ? (
                      <Select
                        value={row.role}
                        onChange={(e) => setRole(row.id, e.target.value)}
                        options={ROLES.map((r) => ({ value: r, label: roleLabel(r) }))}
                      />
                    ) : (
                      <Pill tone={ROLE_TONE[row.role] || "soft"}>{roleLabel(row.role)}</Pill>
                    )}
                  </td>
                  <td data-label={t("common.status")}>
                    <Pill tone={row.status === "active" ? "ok" : "danger"}>
                      {row.status === "active" ? t("users.active") : t("users.disabled")}
                    </Pill>
                  </td>
                  <td style={{ textAlign: "end" }}>
                    {can("manage_staff") ? (
                      <div style={{ display: "inline-flex", gap: 6 }}>
                        <Button icon="key" variant="ghost" onClick={() => setReset({ user: row, password: "" })}>
                          {t("users.resetPassword")}
                        </Button>
                        {row.id !== boot?.me?.id ? (
                          <ConfirmButton
                            icon={row.status === "active" ? "lock" : "check"}
                            variant="ghost"
                            title={t("users.deactivateConfirm")}
                            confirmLabel={row.status === "active" ? t("users.deactivate") : t("users.activate")}
                            cancelLabel={t("common.cancel")}
                            onConfirm={() => toggleActive(row)}
                          >
                            {row.status === "active" ? t("users.deactivate") : t("users.activate")}
                          </ConfirmButton>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div className="card-head">
          <div>
            <div className="card-title">{t("users.matrix")}</div>
            <div className="card-sub">{t("users.matrixHint")}</div>
          </div>
          <Icon name="staff" size={16} />
        </div>
        <div className="perm-table">
          <div className="perm-row perm-head">
            <span>{t("users.screen")}</span>
            <span>{t("users.roleAdmin")}</span>
            <span>{t("users.roleOwner")}</span>
            <span>{t("users.roleSales")}</span>
          </div>
          {SCREENS.map((row) => (
            <div className="perm-row" key={row.key}>
              <span>{t(`nav.${row.key}`)}</span>
              <span>{row.admin ? "✓" : "—"}</span>
              <span>{row.owner ? "✓" : "—"}</span>
              <span>{row.sales ? "✓" : "—"}</span>
            </div>
          ))}
        </div>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("users.add")}
        subtitle={t("users.addHint")}
        width={520}
        footer={
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
            <Button icon="check" variant="primary" loading={busy} onClick={add}>{t("common.save")}</Button>
          </div>
        }
      >
        {/* Four fields, exactly as he asked: name, phone, level, password. The
            phone is the login, so it is the one that has to be unique. */}
        <div className="form-grid form-grid-1">
          <Field label={t("common.name")} hint={t("users.nameHint")}>
            <Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label={t("users.phone")} hint={t("users.phoneHint")}>
            <Input
              dir="ltr"
              inputMode="tel"
              autoComplete="off"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </Field>
          <Field label={t("users.role")}>
            <Select
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              options={ROLES.map((r) => ({ value: r, label: roleLabel(r) }))}
            />
          </Field>
          <Field label={t("users.password")} hint={t("users.passwordHint")}>
            <div className="pw-wrap">
              <Input
                dir="ltr"
                type={showPw ? "text" : "password"}
                autoComplete="new-password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
              <button type="button" className="pw-eye" onClick={() => setShowPw(!showPw)} aria-label={t("users.showPassword")}>
                {showPw ? "🙈" : "👁"}
              </button>
            </div>
          </Field>
        </div>
      </Modal>

      <Modal
        open={!!reset}
        onClose={() => setReset(null)}
        title={t("users.passwordTitle")}
        width={460}
        footer={
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setReset(null)}>{t("common.cancel")}</Button>
            <Button icon="check" variant="primary" loading={busy} onClick={saveReset}>{t("common.save")}</Button>
          </div>
        }
      >
        <p className="small muted">{t("users.passwordBody")}</p>
        <Field label={t("users.password")} hint={t("users.passwordHint")}>
          <Input
            dir="ltr"
            type="password"
            autoComplete="new-password"
            value={reset?.password || ""}
            onChange={(e) => setReset(reset ? { ...reset, password: e.target.value } : null)}
          />
        </Field>
      </Modal>
    </>
  );
}
