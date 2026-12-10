import React, { useEffect, useMemo, useState } from "react";
import { api, fmtDate, money, num } from "../api";
import { useApp } from "../App";
import Attachments from "../Attachments";
import { Avatar, Button, EmptyState, Field, Icon, IconButton, Input, Modal, Pill, Select, Spinner, Textarea, useToast } from "../ui";

type Col = { key: string; labelKey: string; always?: boolean };

const COLS: Col[] = [
  { key: "name", labelKey: "contacts.contact", always: true },
  { key: "company", labelKey: "common.company" },
  { key: "email", labelKey: "contacts.emailAddress" },
  { key: "phone", labelKey: "contacts.phone" },
  { key: "relationship", labelKey: "common.relationship" },
  { key: "owner", labelKey: "contacts.ownerLabel" },
  { key: "created", labelKey: "common.date" },
];

const REL_TONE: Record<string, string> = { customer: "purple", prospect: "soft", partner: "ok" };

export default function Contacts() {
  const { t, locale, currency, boot, can, refresh, navigate } = useApp();
  const toast = useToast();
  // A customer's own invoice history, read from the invoices that point at this
  // contact's id. Nothing here is copied from the invoice row, so a renamed
  // customer or two customers with one name cannot mix their history.
  const [history, setHistory] = useState<{ contact: any; invoices: any[]; spent: number } | null>(null);
  const openHistory = async (row: any) => {
    try {
      const res = await api.get<any>(`/api/contacts/${row.id}`);
      setHistory({ contact: res.contact || row, invoices: res.invoices || [], spent: Number(res.spent || 0) });
    } catch {
      toast.push(t("error.generic"), "error");
    }
  };
  const [tab, setTab] = useState<"all" | "customers" | "prospects" | "companies">("all");
  const [q, setQ] = useState("");
  const [relationship, setRelationship] = useState("");
  const [owner, setOwner] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<any>(null);
  const [columns, setColumns] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("nx_contact_cols") || "") as string[];
    } catch {
      return ["name", "company", "email", "phone", "relationship", "owner"];
    }
  });
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [companyForm, setCompanyForm] = useState<any>({});
  const [companyOpen, setCompanyOpen] = useState(false);
  const [confirmCompany, setConfirmCompany] = useState<any>(null);
  const [facets, setFacets] = useState<any>({ all_count: 0, customers: 0, prospects: 0, companies: 0 });
  const [saving, setSaving] = useState(false);

  const pageSize = 8;

  const loadFacets = async () => {
    try {
      const res = await api.get<any>("/api/contacts?page=1&pageSize=1");
      if (res?.facets) setFacets(res.facets);
    } catch {
      /* keep the last counts */
    }
  };

  const load = async () => {
    setLoading(true);
    try {
      if (tab === "companies") {
        const res = await api.get<any>(`/api/companies?q=${encodeURIComponent(q)}`);
        setData({ rows: res.rows, total: res.rows.length });
        await loadFacets();
      } else {
        const rel = tab === "customers" ? "customer" : tab === "prospects" ? "prospect" : relationship;
        const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
        if (q) params.set("q", q);
        if (rel) params.set("relationship", rel);
        if (owner) params.set("owner", owner);
        const res = await api.get<any>(`/api/contacts?${params}`);
        setData(res);
        if (res?.facets) setFacets(res.facets);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [tab, q, relationship, owner, page]);

  useEffect(() => {
    api.get<any>("/api/overview").then(setOverview).catch(() => {});
  }, []);

  useEffect(() => {
    localStorage.setItem("nx_contact_cols", JSON.stringify(columns));
  }, [columns]);

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize));

  const openNew = () => {
    setEditing({ id: null });
    setForm({ relationship: "prospect", owner_id: boot.me.id, company_name: "" });
  };
  const openEdit = (row: any) => {
    setEditing(row);
    setForm({ ...row, company_name: row.company_name || "" });
  };

  const save = async () => {
    if (!form.name?.trim()) return toast.push(locale === "ar" ? "الاسم مطلوب" : "Name is required", "error");
    setSaving(true);
    try {
      if (editing?.id) {
        await api.patch(`/api/contacts/${editing.id}`, form);
      } else {
        await api.post("/api/contacts", form);
      }
      toast.push(t("common.saved"));
      setEditing(null);
      await load();
      await refresh();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editing?.id) return;
    try {
      await api.del(`/api/contacts/${editing.id}`);
      toast.push(t("common.saved"));
      setEditing(null);
      await load();
      await refresh();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const runImport = async () => {
    const rows = importText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [name, email, phone, company, title] = line.split(",").map((s) => s.trim());
        return { name, email, phone, company_name: company, title };
      });
    if (!rows.length) return;
    try {
      const res = await api.post<{ created: number }>("/api/contacts/import", { rows });
      toast.push(`${res.created} ${t("contacts.imported")}`);
      setImportOpen(false);
      setImportText("");
      await load();
      await refresh();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const openCompanyEdit = (c: any) => {
    setCompanyForm({
      id: c.id,
      name: c.name || "",
      industry: c.industry || "",
      city: c.city || "",
      size: c.size || "",
      domain: c.domain || "",
    });
    setCompanyOpen(true);
  };

  const saveCompany = async () => {
    if (!companyForm.name?.trim()) return;
    try {
      if (companyForm.id) await api.patch(`/api/companies/${companyForm.id}`, companyForm);
      else await api.post("/api/companies", companyForm);
      setCompanyOpen(false);
      setCompanyForm({});
      await load();
      toast.push(t("common.saved"));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const removeCompany = async (companyId?: string) => {
    const id = companyId || companyForm.id;
    if (!id) return;
    try {
      await api.del(`/api/companies/${id}`);
      setCompanyOpen(false);
      setConfirmCompany(null);
      setCompanyForm({});
      await load();
      toast.push(t("common.saved"));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const kpis = useMemo(() => {
    const customers = overview?.totals?.customers ?? 0;
    const wonTotal = overview?.totals?.won_total ?? 0;
    const wonCount = overview?.totals?.won_count ?? 0;
    const added = overview?.totals?.contacts_month ?? 0;
    const avg = customers > 0 ? wonTotal / Math.max(customers, 1) : 0;
    const retention = customers > 0 ? Math.min(100, Math.round((wonCount / customers) * 100)) : 0;
    return [
      { value: num(customers, locale), label: t("contacts.activeCustomers") },
      { value: money(avg, currency, locale), label: t("contacts.avgValue") },
      { value: `${retention}%`, label: t("contacts.retention") },
      { value: num(added, locale), label: t("contacts.addedThisMonth") },
    ];
  }, [overview, locale, currency, t]);

  const pageNumbers = () => {
    const out: (number | "gap")[] = [];
    for (let i = 1; i <= totalPages; i++) {
      if (i === 1 || i === totalPages || Math.abs(i - page) <= 1) out.push(i);
      else if (out[out.length - 1] !== "gap") out.push("gap");
    }
    return out;
  };

  const visibleCols = COLS.filter((c) => c.always || columns.includes(c.key));

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("contacts.title")}</h1>
          <p className="page-sub">{t("contacts.subtitle")}</p>
        </div>
        <div className="page-actions">
          <Button icon="download" onClick={() => api.download("/api/export/contacts.csv", "contacts.csv")}>
            {t("common.exportCsv")}
          </Button>
          <Button icon="upload" onClick={() => setImportOpen(true)}>
            {t("contacts.importContacts")}
          </Button>
          <Button icon="plus" variant="primary" onClick={openNew}>
            {t("contacts.addContact")}
          </Button>
        </div>
      </div>

      <div className="tabs">
        {[
          { key: "all", label: t("contacts.allContacts"), count: facets.all_count },
          { key: "customers", label: t("contacts.customers"), count: facets.customers },
          { key: "prospects", label: t("contacts.prospects"), count: facets.prospects },
          { key: "companies", label: t("contacts.companiesTab"), count: facets.companies },
        ].map((tb) => (
          <button
            key={tb.key}
            className={`tab ${tab === tb.key ? "active" : ""}`}
            onClick={() => {
              setTab(tb.key as any);
              setPage(1);
            }}
          >
            {tb.label}
            <em>{num(tb.count, locale)}</em>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <div className="search-field">
          <Icon name="search" size={15} />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder={t("contacts.searchPlaceholder")} />
        </div>
        <button className={`filter-btn ${filtersOpen || relationship || owner ? "on" : ""}`} onClick={() => setFiltersOpen((v) => !v)}>
          <Icon name="filter2" size={14} />
          {t("common.filters")}
          {relationship || owner ? <span className="count">{(relationship ? 1 : 0) + (owner ? 1 : 0)}</span> : null}
        </button>
        <Select
          value={relationship}
          onChange={(e) => { setRelationship(e.target.value); setPage(1); }}
          options={[
            { value: "", label: `${t("common.relationship")}: ${t("common.all")}` },
            { value: "customer", label: t("relationship.customer") },
            { value: "prospect", label: t("relationship.prospect") },
            { value: "partner", label: t("relationship.partner") },
          ]}
        />
        <div className="grow" />
        {tab === "companies" ? (
          <Button icon="plus" variant="secondary" onClick={() => setCompanyOpen(true)}>
            {t("companies.add")}
          </Button>
        ) : (
          <Button icon="more" variant="secondary" onClick={() => setColumnsOpen(true)}>
            {t("contacts.manageColumns")}
          </Button>
        )}
      </div>

      {filtersOpen && tab !== "companies" ? (
        <div className="card" style={{ marginBottom: 14, padding: 14 }}>
          <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
            <Field label={t("contacts.ownerLabel")} className="small">
              <Select
                value={owner}
                onChange={(e) => { setOwner(e.target.value); setPage(1); }}
                options={[
                  { value: "", label: t("contacts.allOwners") },
                  ...boot.users.map((u: any) => ({ value: u.id, label: u.name })),
                ]}
              />
            </Field>
            <Field label={t("common.relationship")}>
              <Select
                value={relationship}
                onChange={(e) => { setRelationship(e.target.value); setPage(1); }}
                options={[
                  { value: "", label: t("common.all") },
                  { value: "customer", label: t("relationship.customer") },
                  { value: "prospect", label: t("relationship.prospect") },
                  { value: "partner", label: t("relationship.partner") },
                ]}
              />
            </Field>
            <div style={{ alignSelf: "flex-end" }}>
              <Button variant="ghost" icon="close" onClick={() => { setOwner(""); setRelationship(""); }}>
                {t("common.clear")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="table-card">
        {loading ? (
          <Spinner label={t("common.loading")} />
        ) : tab === "companies" ? (
          <table className="table">
            <thead>
              <tr>
                <th>{t("common.company")}</th>
                <th>{t("companies.industry")}</th>
                <th>{t("companies.city")}</th>
                <th>{t("companies.contactsCount")}</th>
                <th>{t("companies.pipeline")}</th>
                <th>{t("common.owner")}</th>
                <th style={{ width: 88 }} />
              </tr>
            </thead>
            <tbody>
              {(data?.rows ?? []).map((c: any) => (
                <tr key={c.id} onClick={() => openCompanyEdit(c)}>
                  <td>
                    <div className="cell-name">
                      <strong>{c.name}</strong>
                      <span>{c.domain}</span>
                    </div>
                  </td>
                  <td>{c.industry || "—"}</td>
                  <td className="cell-muted">{c.city || "—"}</td>
                  <td>{c.contact_count}</td>
                  <td className="cell-strong">{money(c.pipeline_value, currency, locale)}</td>
                  <td>
                    <span className="cell-owner">
                      <Avatar name={c.owner_name || "—"} hue={c.owner_hue ?? 265} size={22} />
                      {c.owner_name || "—"}
                    </span>
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="row-actions">
                      <IconButton icon="edit" label={t("common.edit")} onClick={() => openCompanyEdit(c)} />
                      {can("delete_records") ? (
                        <IconButton icon="trash" label={t("common.delete")} onClick={() => setConfirmCompany(c)} />
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (data?.rows ?? []).length === 0 ? (
          <EmptyState icon="contacts" title={t("contacts.empty")} action={<Button variant="primary" icon="plus" onClick={openNew}>{t("contacts.addContact")}</Button>} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                {visibleCols.map((c) => (
                  <th key={c.key}>{t(c.labelKey)}</th>
                ))}
                <th style={{ width: 44 }} />
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row: any) => (
                <tr key={row.id} onClick={() => openEdit(row)}>
                  {visibleCols.map((c) => {
                    if (c.key === "name")
                      return (
                        <td key={c.key}>
                          <div className="cell-name">
                            <strong>{locale === "ar" && row.name_ar ? row.name_ar : row.name}</strong>
                            <span>{locale === "ar" && row.title_ar ? row.title_ar : row.title || "—"}</span>
                          </div>
                        </td>
                      );
                    if (c.key === "company") return <td key={c.key}>{row.company_name || "—"}</td>;
                    if (c.key === "email") return <td key={c.key} className="cell-muted">{row.email || "—"}</td>;
                    if (c.key === "phone") return <td key={c.key} className="cell-muted">{row.phone || "—"}</td>;
                    if (c.key === "relationship")
                      return (
                        <td key={c.key}>
                          <Pill tone={REL_TONE[row.relationship] || "soft"}>{t(`relationship.${row.relationship}`)}</Pill>
                        </td>
                      );
                    if (c.key === "owner")
                      return (
                        <td key={c.key}>
                          <span className="cell-owner">
                            <Avatar name={row.owner_name || "—"} hue={row.owner_hue ?? 265} size={22} />
                            {row.owner_name || "—"}
                          </span>
                        </td>
                      );
                    return <td key={c.key} className="cell-muted">{fmtDate(row.created_at, locale, { day: "numeric", month: "short", year: "numeric" })}</td>;
                  })}
                  <td onClick={(e) => e.stopPropagation()}>
                    <IconButton
                      icon="invoices"
                      label={locale === "ar" ? "فواتير العميل" : "Customer invoices"}
                      onClick={() => openHistory(row)}
                    />
                    <IconButton icon="edit" label={t("common.edit")} onClick={() => openEdit(row)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab !== "companies" && !loading ? (
          <div className="table-foot">
            <span>
              {t("common.showing")} {Math.min((page - 1) * pageSize + 1, data?.total ?? 0)}–
              {Math.min(page * pageSize, data?.total ?? 0)} {t("common.of")} {num(data?.total ?? 0, locale)}{" "}
              {t("contacts.showingOf")}
            </span>
            <div className="pager">
              <button disabled={page === 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                {t("common.previous")}
              </button>
              {pageNumbers().map((p, i) =>
                p === "gap" ? (
                  <span key={`g${i}`} className="gap">
                    …
                  </span>
                ) : (
                  <button key={p} className={page === p ? "active" : ""} onClick={() => setPage(p)}>
                    {p}
                  </button>
                )
              )}
              <button disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                {t("common.next")}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="kpi-strip">
        {kpis.map((k) => (
          <div className="kpi-cell" key={k.label}>
            <div className="kpi-value">{k.value}</div>
            <div className="kpi-label">{k.label}</div>
          </div>
        ))}
      </div>

      {/* contact modal */}
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.id ? t("contacts.editTitle") : t("contacts.newTitle")}
        footer={
          <>
            {editing?.id && can("delete_records") ? (
              <Button variant="ghost" icon="trash" onClick={remove} style={{ marginInlineEnd: "auto", color: "var(--danger)" }}>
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
          {/* He adds contacts at the counter, so a new one is a name and a phone
              number and nothing else. Everything else stays on the record and
              comes back when the contact is opened for editing. */}
          <Field label={t("contacts.fullName")}>
            <Input
              value={form.name || ""}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !editing?.id) save();
              }}
              autoFocus
            />
          </Field>
          {editing?.id ? (
            <Field label={t("contacts.jobTitle")}>
              <Input value={form.title || ""} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </Field>
          ) : null}
          {editing?.id ? (
            <Field label={t("common.company")}>
              <Input value={form.company_name || ""} onChange={(e) => setForm({ ...form, company_name: e.target.value })} placeholder="Nile Commerce" />
            </Field>
          ) : null}
          {editing?.id ? (
            <Field label={t("common.email")}>
              <Input type="email" value={form.email || ""} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
          ) : null}
          <Field label={t("common.phone")}>
            <Input
              value={form.phone || ""}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !editing?.id) save();
              }}
            />
          </Field>
          {editing?.id ? (
            <>
              <Field label={t("common.relationship")}>
                <Select
                  value={form.relationship || "prospect"}
                  onChange={(e) => setForm({ ...form, relationship: e.target.value })}
                  options={[
                    { value: "prospect", label: t("relationship.prospect") },
                    { value: "customer", label: t("relationship.customer") },
                    { value: "partner", label: t("relationship.partner") },
                  ]}
                />
              </Field>
              <Field label={t("common.owner")}>
                <Select
                  value={form.owner_id || ""}
                  onChange={(e) => setForm({ ...form, owner_id: e.target.value })}
                  options={boot.users.map((u: any) => ({ value: u.id, label: u.name }))}
                />
              </Field>
              <Field label={t("common.source")}>
                <Input value={form.source || ""} onChange={(e) => setForm({ ...form, source: e.target.value })} />
              </Field>
              <Field label={t("common.notes")} className="span-2">
                <Textarea value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </Field>
            </>
          ) : null}
        </div>
        {editing?.id ? (
          <div style={{ marginTop: 16, borderTop: "1px solid var(--line)", paddingTop: 14 }}>
            <Attachments entityType="contact" entityId={editing.id} title={t("attachments.title")} hint={t("attachments.hint")} />
          </div>
        ) : null}
      </Modal>

      {/* import modal */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={t("contacts.importTitle")}
        subtitle={t("contacts.importHint")}
        footer={
          <>
            <Button onClick={() => setImportOpen(false)}>{t("common.cancel")}</Button>
            <Button variant="primary" onClick={runImport}>{t("contacts.importRun")}</Button>
          </>
        }
      >
        <Textarea
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          style={{ minHeight: 170, fontFamily: "ui-monospace, monospace", fontSize: 12 }}
          placeholder={"Aya Sultan, aya@example.com, +20 100 111 2233, Sultan Interiors, Founder\nBassel Hany, bassel@example.com, +20 101 222 3344, Hany Dental, Director"}
        />
      </Modal>

      {/* columns modal */}
      <Modal
        open={columnsOpen}
        onClose={() => setColumnsOpen(false)}
        title={t("contacts.columnsTitle")}
        subtitle={t("contacts.columnsHint")}
        width={420}
        footer={<Button variant="primary" onClick={() => setColumnsOpen(false)}>{t("common.save")}</Button>}
      >
        <div className="stack" style={{ gap: 4 }}>
          {COLS.map((c) => (
            <label key={c.key} className="perm-row" style={{ cursor: c.always ? "default" : "pointer" }}>
              <span>{t(c.labelKey)}</span>
              <input
                type="checkbox"
                checked={c.always || columns.includes(c.key)}
                disabled={c.always}
                onChange={(e) =>
                  setColumns((prev) => (e.target.checked ? [...prev, c.key] : prev.filter((k) => k !== c.key)))
                }
              />
            </label>
          ))}
        </div>
      </Modal>

      {/* company modal */}
      <Modal
        open={companyOpen}
        onClose={() => setCompanyOpen(false)}
        title={companyForm.id ? t("companies.editTitle") : t("companies.newTitle")}
        footer={
          <>
            {companyForm.id && can("delete_records") ? (
              <Button variant="ghost" icon="trash" onClick={() => removeCompany()} style={{ marginInlineEnd: "auto", color: "var(--danger)" }}>
                {t("common.delete")}
              </Button>
            ) : null}
            <Button onClick={() => setCompanyOpen(false)}>{t("common.cancel")}</Button>
            <Button variant="primary" onClick={saveCompany}>
              {companyForm.id ? t("common.save") : t("common.create")}
            </Button>
          </>
        }
      >
        <div className="form-grid">
          <Field label={t("companies.name")}>
            <Input value={companyForm.name || ""} onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })} autoFocus />
          </Field>
          <Field label={t("companies.industry")}>
            <Input value={companyForm.industry || ""} onChange={(e) => setCompanyForm({ ...companyForm, industry: e.target.value })} />
          </Field>
          <Field label={t("companies.city")}>
            <Input value={companyForm.city || ""} onChange={(e) => setCompanyForm({ ...companyForm, city: e.target.value })} />
          </Field>
          <Field label={t("companies.size")}>
            <Input value={companyForm.size || ""} onChange={(e) => setCompanyForm({ ...companyForm, size: e.target.value })} placeholder="10-50" />
          </Field>
          <Field label={t("companies.domain")} className="span-2">
            <Input value={companyForm.domain || ""} onChange={(e) => setCompanyForm({ ...companyForm, domain: e.target.value })} placeholder="company.com" />
          </Field>
        </div>
      </Modal>

      {/* company delete confirm */}
      <Modal
        open={!!confirmCompany}
        onClose={() => setConfirmCompany(null)}
        title={t("companies.deleteConfirm")}
        width={440}
        footer={
          <>
            <Button onClick={() => setConfirmCompany(null)}>{t("common.cancel")}</Button>
            <Button variant="danger" onClick={() => removeCompany(confirmCompany?.id)}>
              {t("common.delete")}
            </Button>
          </>
        }
      >
        <p className="muted">
          {confirmCompany?.name} — {t("companies.deleteConfirm")}
        </p>
      </Modal>

      <Modal
        open={!!history}
        onClose={() => setHistory(null)}
        title={`${locale === "ar" ? "فواتير" : "Invoices"} · ${history?.contact?.name || ""}`}
        width={720}
      >
        {history ? (
          <>
            <div className="inv-totals" style={{ width: "100%", marginBottom: 12 }}>
              <div className="row">
                <span className="muted">{locale === "ar" ? "عدد الفواتير" : "Invoices"}</span>
                <span>{num(history.invoices.length, locale)}</span>
              </div>
              <div className="row grand">
                <span>{locale === "ar" ? "إجمالي المدفوع" : "Total paid"}</span>
                <span>{money(history.spent, "EGP", locale)}</span>
              </div>
            </div>
            {history.invoices.length === 0 ? (
              <EmptyState icon="invoices" title={locale === "ar" ? "مفيش فواتير للعميل ده" : "No invoices for this customer yet"} />
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("invoices.number")}</th>
                    <th>{t("invoices.issueDate")}</th>
                    <th>{t("invoices.status")}</th>
                    <th>{t("common.total")}</th>
                    <th>{t("invoices.paidSoFar")}</th>
                    <th>{t("invoices.remaining")}</th>
                  </tr>
                </thead>
                <tbody>
                  {history.invoices.map((inv: any) => (
                    <tr key={inv.id} onClick={() => { setHistory(null); navigate(`/invoices/${inv.id}`); }} style={{ cursor: "pointer" }}>
                      <td>{inv.number}</td>
                      <td>{fmtDate(inv.issue_date, locale)}</td>
                      <td>
                        <Pill tone={inv.status === "paid" ? "success" : inv.status === "sent" || inv.status === "partial" ? "info" : "neutral"}>
                          {t(`invoices.${inv.status || "draft"}`)}
                        </Pill>
                      </td>
                      <td>{money(inv.total, inv.currency || "EGP", locale)}</td>
                      <td>{money(inv.paid || 0, inv.currency || "EGP", locale)}</td>
                      <td>{money(inv.due || 0, inv.currency || "EGP", locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        ) : null}
      </Modal>
    </>
  );
}
