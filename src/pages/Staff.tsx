import React, { useEffect, useMemo, useState } from "react";
import { api, money, num } from "../api";
import { useApp } from "../App";
import { Avatar, Button, EmptyState, Field, Icon, Input, Modal, Pill, Segmented, Select, Spinner, useToast } from "../ui";

const ROLE_TONE: Record<string, string> = { owner: "purple", admin: "purple", manager: "warn", agent: "soft", viewer: "neutral" };
const PERMS = ["view_all", "edit_records", "delete_records", "assign_records", "view_finance", "manage_finance", "manage_staff", "manage_settings", "manage_products"];

export default function Staff() {
  const { t, locale, currency, boot, can, refresh } = useApp();
  const toast = useToast();
  const [tab, setTab] = useState("people");
  const [view, setView] = useState("list");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  const [teamOpen, setTeamOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState<any>({ name: "", email: "", role: "agent", title: "" });
  const [inviteResult, setInviteResult] = useState<any>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [invites, setInvites] = useState<any[]>([]);
  const [teamForm, setTeamForm] = useState<any>({});
  const [perms, setPerms] = useState<Record<string, string[]>>({});
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get<any>("/api/staff");
      setData(res);
      setPerms(res.rolePermissions);
    } finally {
      setLoading(false);
    }
  };

  const loadInvites = async () => {
    try {
      const res = await api.get<any>("/api/invites");
      setInvites(res.rows || []);
    } catch {
      setInvites([]);
    }
  };

  useEffect(() => {
    load();
    loadInvites();
  }, []);

  const users = data?.users ?? [];
  const teams = data?.teams ?? [];
  const userName = (id: string) => users.find((u: any) => u.id === id)?.name ?? "—";

  const tree = useMemo(() => {
    const byManager: Record<string, any[]> = {};
    for (const u of users) (byManager[u.manager_id || "root"] ||= []).push(u);
    return byManager;
  }, [users]);

  const sendInvite = async () => {
    if (!inviteForm.email.includes("@") || !inviteForm.name.trim()) {
      toast.push(t("error.generic"), "error");
      return;
    }
    setInviteBusy(true);
    try {
      const res = await api.post<any>("/api/staff/invite", { ...inviteForm, origin: window.location.origin });
      setInviteResult(res);
      loadInvites();
    } catch (e: any) {
      toast.push(e.status === 409 ? t("staff.emailTaken") : t("error.generic"), "error");
    } finally {
      setInviteBusy(false);
    }
  };

  const openNew = () => {
    setEditing({ id: null });
    setForm({ role: "agent", team_id: teams[0]?.id || "", manager_id: boot.me.id, quota_monthly: 0 });
  };

  const save = async () => {
    setSaving(true);
    try {
      if (editing?.id) {
        await api.patch(`/api/staff/${editing.id}`, form);
        toast.push(t("common.saved"));
      } else {
        const res = await api.post<{ password: string }>("/api/staff", form);
        setCreated({ email: form.email, password: res.password });
      }
      setEditing(null);
      await load();
      await refresh();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : e.status === 409 ? "Email already used" : t("error.generic"), "error");
    } finally {
      setSaving(false);
    }
  };

  const saveTeam = async () => {
    try {
      await api.post("/api/teams", teamForm);
      setTeamOpen(false);
      setTeamForm({});
      await load();
      await refresh();
    } catch (e: any) {
      toast.push(t("error.generic"), "error");
    }
  };

  const togglePerm = async (role: string, perm: string) => {
    const current = perms[role] ?? [];
    const next = current.includes(perm) ? current.filter((p) => p !== perm) : [...current, perm];
    setPerms({ ...perms, [role]: next });
    try {
      await api.patch(`/api/roles/${role}`, { permissions: next });
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
      await load();
    }
  };

  if (loading) return <Spinner label={t("common.loading")} />;

  const renderNode = (u: any, depth = 0) => {
    const reports = tree[u.id] ?? [];
    return (
      <div key={u.id}>
        <div className="h-node" style={{ cursor: "pointer" }} onClick={() => { setEditing(u); setForm(u); }}>
          <Avatar name={u.name} hue={u.hue} size={30} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600 }}>{locale === "ar" && u.name_ar ? u.name_ar : u.name}</div>
            <div style={{ fontSize: 11, color: "var(--muted)" }}>{u.title || "—"}</div>
          </div>
          <Pill tone={ROLE_TONE[u.role]}>{t(`staff.${u.role}`)}</Pill>
          <span className="small muted">{u.team_id ? teams.find((tm: any) => tm.id === u.team_id)?.name : "—"}</span>
        </div>
        {reports.length > 0 ? <div className="h-children">{reports.map((r: any) => renderNode(r, depth + 1))}</div> : null}
      </div>
    );
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("staff.title")}</h1>
          <p className="page-sub">
            {t("staff.subtitle")} · {users.length} {t("staff.members")} · {teams.length} {t("staff.teams").toLowerCase()}
          </p>
        </div>
        <div className="page-actions">
          {tab === "teams" ? (
            <Button icon="plus" variant="primary" onClick={() => setTeamOpen(true)}>
              {t("staff.addTeam")}
            </Button>
          ) : tab === "people" && can("manage_staff") ? (
            <>
              <Button icon="mail" onClick={() => setInviteOpen(true)}>
                {t("staff.invite")}
              </Button>
              <Button icon="plus" variant="primary" onClick={openNew}>
                {t("staff.addStaff")}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <div className="tabs">
        {[
          { key: "people", label: t("staff.people"), count: users.length },
          { key: "teams", label: t("staff.teams"), count: teams.length },
          { key: "roles", label: t("staff.roles"), count: 5 },
        ].map((tb) => (
          <button key={tb.key} className={`tab ${tab === tb.key ? "active" : ""}`} onClick={() => setTab(tb.key)}>
            {tb.label}
            <em>{tb.count}</em>
          </button>
        ))}
        <div style={{ marginInlineStart: "auto", paddingBottom: 10 }}>
          {tab === "people" ? (
            <Segmented
              value={view}
              onChange={setView}
              options={[
                { value: "list", label: t("staff.list") },
                { value: "hierarchy", label: t("staff.hierarchy") },
              ]}
            />
          ) : null}
        </div>
      </div>

      {tab === "people" ? (
        view === "list" ? (
          <div className="table-card">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("staff.team")}</th>
                  <th>{t("staff.reportsTo")}</th>
                  <th>{t("common.role")}</th>
                  <th>{t("staff.quota")}</th>
                  <th>{t("staff.pipeline")}</th>
                  <th>{t("common.status")}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u: any) => (
                  <tr key={u.id} onClick={() => { setEditing(u); setForm(u); }}>
                    <td>
                      <div className="row" style={{ gap: 9 }}>
                        <Avatar name={u.name} hue={u.hue} size={28} />
                        <div className="cell-name">
                          <strong>{locale === "ar" && u.name_ar ? u.name_ar : u.name}</strong>
                          <span>{u.title || u.email}</span>
                        </div>
                      </div>
                    </td>
                    <td className="cell-muted">{u.team_id ? teams.find((tm: any) => tm.id === u.team_id)?.name : "—"}</td>
                    <td className="cell-muted">{u.manager_id ? userName(u.manager_id) : "—"}</td>
                    <td>
                      <Pill tone={ROLE_TONE[u.role]}>{t(`staff.${u.role}`)}</Pill>
                    </td>
                    <td className="cell-muted">{u.quota_monthly ? money(u.quota_monthly, currency, locale) : "—"}</td>
                    <td className="cell-strong">{money(u.pipeline_value, currency, locale)}</td>
                    <td>
                      <Pill tone={u.status === "active" ? "ok" : "danger"}>
                        {u.status === "active" ? t("staff.statusActive") : t("staff.statusDisabled")}
                      </Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card">
            <div className="card-head">
              <div className="card-title">{t("staff.hierarchy")}</div>
              <span className="small muted">{t("staff.reportsTo")}</span>
            </div>
            <div className="hierarchy">
              {(tree.root ?? []).map((u: any) => renderNode(u))}
              {users.filter((u: any) => u.manager_id && !users.some((x: any) => x.id === u.manager_id)).map((u: any) => renderNode(u))}
            </div>
          </div>
        )
      ) : null}

      {tab === "teams" ? (
        <div className="cards" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
          {teams.map((team: any) => {
            const members = users.filter((u: any) => u.team_id === team.id);
            return (
              <div className="card team-card" key={team.id}>
                <div className="spread">
                  <div>
                    <div className="card-title">{locale === "ar" && team.name_ar ? team.name_ar : team.name}</div>
                    <div className="card-sub">{team.focus || "—"}</div>
                  </div>
                  <Pill tone="purple">{members.length} {t("staff.members")}</Pill>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <div className="team-members">
                    {members.slice(0, 6).map((m: any) => (
                      <Avatar key={m.id} name={m.name} hue={m.hue} size={26} />
                    ))}
                  </div>
                </div>
                <div className="spread" style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
                  <span className="small muted">{t("staff.teamLead")}</span>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>{team.lead_id ? userName(team.lead_id) : "—"}</span>
                </div>
                <div className="spread">
                  <span className="small muted">{t("staff.pipeline")}</span>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>{money(team.pipeline_value, currency, locale)}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {tab === "roles" ? (
        <div className="cards" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
          {["owner", "admin", "manager", "agent", "viewer"].map((role) => (
            <div className="card" key={role}>
              <div className="spread" style={{ marginBottom: 6 }}>
                <div className="card-title">{t(`staff.${role}`)}</div>
                <Pill tone={ROLE_TONE[role]}>{users.filter((u: any) => u.role === role).length}</Pill>
              </div>
              <p className="small muted" style={{ marginBottom: 12 }}>
                {t(`staff.role${role[0].toUpperCase()}${role.slice(1)}`)}
              </p>
              <div className="perm-grid">
                {PERMS.map((perm) => (
                  <div className="perm-row" key={perm}>
                    <span>{t(`staff.permLabels.${perm}`)}</span>
                    <button
                      className={`switch ${(perms[role] ?? []).includes(perm) ? "on" : ""}`}
                      disabled={!can("manage_staff") || role === "owner"}
                      onClick={() => togglePerm(role, perm)}
                      aria-label={perm}
                    />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* staff modal */}
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.id ? t("staff.editTitle") : t("staff.newTitle")}
        footer={
          <>
            {editing?.id && editing.role !== "owner" && can("manage_staff") ? (
              <Button
                variant="ghost"
                icon="trash"
                style={{ marginInlineEnd: "auto", color: "var(--danger)" }}
                onClick={async () => {
                  await api.del(`/api/staff/${editing.id}`);
                  setEditing(null);
                  await load();
                  await refresh();
                }}
              >
                {t("common.delete")}
              </Button>
            ) : null}
            <Button onClick={() => setEditing(null)}>{t("common.cancel")}</Button>
            <Button variant="primary" loading={saving} onClick={save}>
              {editing?.id ? t("common.save") : t("common.create")}
            </Button>
          </>
        }
      >
        <div className="form-grid">
          <Field label={t("common.name")}>
            <Input value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
          </Field>
          <Field label={t("common.email")}>
            {/* The address is the login. It stays editable so the owner can put
                his real address on his own account, and the server refuses one
                that already belongs to somebody else. */}
            <Input type="email" value={form.email || ""} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label={t("contacts.jobTitle")}>
            <Input value={form.title || ""} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </Field>
          <Field label={t("common.role")}>
            <Select
              value={form.role || "agent"}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              options={["admin", "manager", "agent", "viewer"].map((r) => ({ value: r, label: t(`staff.${r}`) }))}
            />
          </Field>
          <Field label={t("staff.team")}>
            <Select
              value={form.team_id || ""}
              onChange={(e) => setForm({ ...form, team_id: e.target.value })}
              options={[{ value: "", label: t("common.none") }, ...teams.map((tm: any) => ({ value: tm.id, label: tm.name }))]}
            />
          </Field>
          <Field label={t("staff.reportsTo")}>
            <Select
              value={form.manager_id || ""}
              onChange={(e) => setForm({ ...form, manager_id: e.target.value })}
              options={[{ value: "", label: t("common.none") }, ...users.filter((u: any) => u.id !== editing?.id).map((u: any) => ({ value: u.id, label: u.name }))]}
            />
          </Field>
          <Field label={t("staff.quota")}>
            <Input type="number" value={form.quota_monthly ?? 0} onChange={(e) => setForm({ ...form, quota_monthly: Number(e.target.value) })} />
          </Field>
          <Field label={t("common.status")}>
            <Select
              value={form.status || "active"}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
              options={[
                { value: "active", label: t("staff.statusActive") },
                { value: "disabled", label: t("staff.statusDisabled") },
              ]}
            />
          </Field>
          <Field label={t("staff.setPassword")} hint={t("staff.tempHint")} className="span-2">
            <Input type="text" value={form.password || ""} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="••••••••" />
          </Field>
        </div>
      </Modal>

      <Modal
        open={!!created}
        onClose={() => setCreated(null)}
        title={t("staff.tempPassword")}
        width={460}
        footer={<Button variant="primary" onClick={() => setCreated(null)}>{t("common.close")}</Button>}
      >
        <p className="small muted">{t("staff.tempHint")}</p>
        <div className="card" style={{ padding: 14 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="small muted">{t("common.email")}</span>
            <code>{created?.email}</code>
          </div>
          <div className="row" style={{ justifyContent: "space-between", marginTop: 8 }}>
            <span className="small muted">{t("common.password")}</span>
            <code>{created?.password}</code>
          </div>
        </div>
      </Modal>

      <Modal
        open={teamOpen}
        onClose={() => setTeamOpen(false)}
        title={t("staff.newTeamTitle")}
        footer={
          <>
            <Button onClick={() => setTeamOpen(false)}>{t("common.cancel")}</Button>
            <Button variant="primary" onClick={saveTeam}>{t("common.create")}</Button>
          </>
        }
      >
        <Field label={t("staff.teamName")}>
          <Input value={teamForm.name || ""} onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })} autoFocus />
        </Field>
        <Field label={t("staff.focus")}>
          <Input value={teamForm.focus || ""} onChange={(e) => setTeamForm({ ...teamForm, focus: e.target.value })} />
        </Field>
        <Field label={t("staff.teamLead")}>
          <Select
            value={teamForm.lead_id || ""}
            onChange={(e) => setTeamForm({ ...teamForm, lead_id: e.target.value })}
            options={[{ value: "", label: t("common.none") }, ...users.map((u: any) => ({ value: u.id, label: u.name }))]}
          />
        </Field>
      </Modal>
      <Modal
        open={inviteOpen}
        onClose={() => { setInviteOpen(false); setInviteResult(null); }}
        title={t("staff.inviteTitle")}
        subtitle={t("staff.inviteHint")}
        footer={
          <>
            <Button onClick={() => { setInviteOpen(false); setInviteResult(null); }}>{t("common.close")}</Button>
            {!inviteResult ? (
              <Button variant="primary" loading={inviteBusy} onClick={sendInvite}>{t("staff.inviteSend")}</Button>
            ) : null}
          </>
        }
      >
        {inviteResult ? (
          <div>
            <p className="small muted">{inviteResult.sent ? t("staff.inviteSent") : t("staff.inviteManual")}</p>
            <div className="card" style={{ padding: 14 }}>
              <div className="small muted">{t("staff.inviteLink")}</div>
              <code style={{ wordBreak: "break-all", fontSize: 12 }}>{inviteResult.link}</code>
              <Button
                size="sm"
                icon="copy"
                style={{ marginTop: 8 }}
                onClick={async () => {
                  await navigator.clipboard.writeText(inviteResult.link);
                  toast.push(t("common.copied"));
                }}
              >
                {t("common.copy")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="form-grid">
            <Field label={t("staff.name")}>
              <Input value={inviteForm.name} onChange={(e) => setInviteForm({ ...inviteForm, name: e.target.value })} />
            </Field>
            <Field label={t("common.email")}>
              <Input type="email" value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} />
            </Field>
            <Field label={t("staff.role")}>
              <Select
                value={inviteForm.role}
                onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}
                options={["admin", "manager", "agent", "viewer"].map((r) => ({ value: r, label: t(`staff.${r}`) }))}
              />
            </Field>
            <Field label={t("staff.jobTitle")}>
              <Input value={inviteForm.title} onChange={(e) => setInviteForm({ ...inviteForm, title: e.target.value })} />
            </Field>
          </div>
        )}
      </Modal>

      {invites.filter((i) => i.status === "pending").length > 0 ? (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="card-head">
            <div className="card-title">{t("staff.pendingInvites")}</div>
          </div>
          <div className="stack" style={{ gap: 0 }}>
            {invites.filter((i) => i.status === "pending").map((i) => (
              <div key={i.id} className="spread" style={{ padding: "8px 0", borderTop: "1px solid var(--line)" }}>
                <span className="small">
                  {i.name} · <span className="muted">{i.email}</span> · {i.role}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  onClick={async () => {
                    await api.del(`/api/invites/${i.id}`);
                    loadInvites();
                  }}
                >
                  {t("common.cancel")}
                </Button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
