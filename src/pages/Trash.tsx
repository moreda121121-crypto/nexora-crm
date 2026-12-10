import { useEffect, useState } from "react";
import { api } from "../api";
import { useApp } from "../App";
import { Button, EmptyState, Modal, Pill, Spinner, useToast } from "../ui";

const ENTITY_LABEL: Record<string, string> = {
  contacts: "contacts",
  companies: "companies",
  deals: "deals",
  leads: "leads",
  tasks: "tasks",
  events: "calendar",
  invoices: "invoices",
  orders: "orders",
  conversations: "conversations",
  products: "products",
};

export default function Trash() {
  const { t, boot, can, refresh } = useApp();
  const toast = useToast();
  const [confirmRow, setConfirmRow] = useState<any>(null);
  const [rows, setRows] = useState<any[] | null>(null);
  const [busy, setBusy] = useState<string>("");
  const isOwner = boot.me?.role === "owner";

  const load = async () => {
    try {
      const res = await api.get<{ rows: any[] }>("/api/trash");
      setRows(res.rows);
    } catch {
      setRows([]);
    }
  };

  useEffect(() => { load(); }, []);

  const restore = async (row: any) => {
    setBusy(row.entity + row.id);
    try {
      await api.post(`/api/records/${row.entity}/${row.id}/restore`, {});
      setRows((prev) => (prev || []).filter((r) => !(r.entity === row.entity && r.id === row.id)));
      toast.push(t("trash.restored"));
      refresh();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setBusy("");
    }
  };

  const destroy = async (row: any) => {
    setBusy(row.entity + row.id);
    try {
      await api.del(`/api/records/${row.entity}/${row.id}/hard`);
      setRows((prev) => (prev || []).filter((r) => !(r.entity === row.entity && r.id === row.id)));
      toast.push(t("trash.destroyed"));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("trash.ownerOnly") : t("error.generic"), "error");
    } finally {
      setBusy("");
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("trash.title")}</h1>
          <p className="page-sub">{t("trash.subtitle")}</p>
        </div>
        <Pill tone="soft">{rows?.length ?? 0}</Pill>
      </div>

      <div className="card">
        {rows === null ? (
          <div style={{ padding: 24 }}><Spinner /></div>
        ) : rows.length === 0 ? (
          <EmptyState icon="trash" title={t("trash.empty")} hint={t("trash.emptySub")} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>{t("common.type")}</th>
                <th>{t("common.name")}</th>
                <th>{t("trash.deletedBy")}</th>
                <th>{t("common.date")}</th>
                <th style={{ textAlign: "end" }}>{t("common.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.entity + row.id}>
                  <td><span className="tag">{t(`nav.${ENTITY_LABEL[row.entity] || row.entity}`)}</span></td>
                  <td className="cell-strong">{row.label || row.id}</td>
                  <td className="cell-muted">{row.deleted_by_name || "—"}</td>
                  <td className="cell-muted">
                    {new Date(row.deleted_at).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                  </td>
                  <td>
                    <div className="row-actions">
                      {can("restore_records") ? (
                        <Button icon="restore" loading={busy === row.entity + row.id} onClick={() => restore(row)}>
                          {t("trash.restore")}
                        </Button>
                      ) : null}
                      {isOwner ? (
                        <Button icon="trash" variant="ghost" loading={busy === row.entity + row.id} onClick={() => setConfirmRow(row)}>
                          {t("trash.deleteForever")}
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Modal
        open={!!confirmRow}
        onClose={() => setConfirmRow(null)}
        title={t("trash.confirmHard")}
        width={440}
        footer={
          <>
            <Button onClick={() => setConfirmRow(null)}>{t("common.cancel")}</Button>
            <Button
              variant="danger"
              onClick={() => {
                const row = confirmRow;
                setConfirmRow(null);
                if (row) destroy(row);
              }}
            >
              {t("trash.deleteForever")}
            </Button>
          </>
        }
      >
        <p className="muted">
          {confirmRow?.label || confirmRow?.id} — {t("trash.confirmHard")}
        </p>
      </Modal>
    </>
  );
}
