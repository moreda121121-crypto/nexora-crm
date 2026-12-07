import React, { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Button, Icon, useToast } from "./ui";
import { useApp } from "./App";

type Attachment = {
  id: string;
  filename: string;
  mime: string;
  size: number;
  created_at: string;
  uploaded_by_name?: string;
};

const humanSize = (bytes: number) => {
  if (!bytes) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export default function Attachments({
  entityType,
  entityId,
  title = "Files",
  hint = "PDF, images or documents up to 1.2 MB",
}: {
  entityType: string;
  entityId: string;
  title?: string;
  hint?: string;
}) {
  const toast = useToast();
  const { t } = useApp();
  const [rows, setRows] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    try {
      const res = await api.get<any>(`/api/attachments?entity_type=${encodeURIComponent(entityType)}&entity_id=${encodeURIComponent(entityId)}`);
      setRows(res.rows || []);
    } catch {
      setRows([]);
    }
  };

  useEffect(() => {
    if (entityId) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityType, entityId]);

  const upload = async (file: File) => {
    if (file.size > 1_200_000) {
      toast.push(t("attachments.tooLarge"), "error");
      return;
    }
    setBusy(true);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || "");
          resolve(result.slice(result.indexOf(",") + 1));
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await api.post("/api/attachments", {
        entity_type: entityType,
        entity_id: entityId,
        filename: file.name,
        mime: file.type || "application/octet-stream",
        data,
      });
      await load();
      toast.push(t("attachments.attached"));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("attachments.uploadFailed"), "error");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const download = async (row: Attachment) => {
    try {
      const res = await fetch(`/api/attachments/${row.id}/file`, { credentials: "include" });
      if (!res.ok) throw new Error("failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = row.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch {
      toast.push(t("attachments.downloadFailed"), "error");
    }
  };

  const remove = async (row: Attachment) => {
    try {
      await api.del(`/api/attachments/${row.id}`);
      await load();
    } catch {
      toast.push(t("attachments.removeFailed"), "error");
    }
  };

  return (
    <div>
      <div className="spread" style={{ marginBottom: 8 }}>
        <div>
          <div className="label">{title}</div>
          <div className="small muted">{hint}</div>
        </div>
        <Button size="sm" icon="download" loading={busy} onClick={() => inputRef.current?.click()}>
          {t("attachments.attach")}
        </Button>
      </div>
      <input
        ref={inputRef}
        type="file"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) upload(file);
        }}
      />
      {rows.length === 0 ? (
        <div className="small muted" style={{ padding: "6px 0" }}>
          {t("attachments.empty")}
        </div>
      ) : (
        <div className="stack" style={{ gap: 0 }}>
          {rows.map((row) => (
            <div key={row.id} className="spread" style={{ padding: "7px 0", borderTop: "1px solid var(--line)" }}>
              <button className="linkish" onClick={() => download(row)} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <Icon name="file" size={14} />
                <span>{row.filename}</span>
                <em className="small muted" style={{ fontStyle: "normal" }}>
                  {humanSize(row.size)}
                </em>
              </button>
              <button className="icon-btn" aria-label="Remove" onClick={() => remove(row)}>
                <Icon name="trash" size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
