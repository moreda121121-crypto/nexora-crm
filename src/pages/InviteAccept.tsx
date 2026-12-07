import React, { useEffect, useState } from "react";
import { Button, Field, Input, Logo, Spinner } from "../ui";

export default function InviteAccept({ token }: { token: string }) {
  const [invite, setInvite] = useState<any>(null);
  const [workspace, setWorkspace] = useState("");
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/invite/${token}`);
        if (!res.ok) throw new Error("invalid");
        const data = await res.json();
        setInvite(data.invite);
        setWorkspace(data.workspaceName);
        setName(data.invite.name || "");
      } catch {
        setError("This invitation link is no longer valid. Ask an admin to send a new one.");
      }
    })();
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      setMessage("Use at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setMessage("The two passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/invite/${token}/accept`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, password }),
      });
      if (!res.ok) throw new Error("failed");
      window.location.href = "/overview";
    } catch {
      setMessage("That did not work. The invitation may have expired.");
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <div className="auth-wrap">
        <div className="auth-card">
          <Logo size={34} />
          <h2 style={{ marginTop: 16 }}>Invitation expired</h2>
          <p className="muted small">{error}</p>
        </div>
      </div>
    );
  }
  if (!invite) return <Spinner label="Loading invitation" />;

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <div className="row" style={{ gap: 10, marginBottom: 18 }}>
          <Logo size={32} />
          <div>
            <div style={{ fontWeight: 700 }}>{workspace}</div>
            <div className="small muted">You have been invited as {invite.role}</div>
          </div>
        </div>
        <h2 style={{ fontSize: 20, marginBottom: 4 }}>Set up your account</h2>
        <p className="small muted" style={{ marginBottom: 18 }}>
          {invite.email}
        </p>
        <Field label="Your name">
          <Input value={name} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <Field label="Password" hint="At least 8 characters">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <Field label="Confirm password">
          <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </Field>
        {message ? (
          <p className="small" style={{ color: "var(--danger)", marginBottom: 10 }}>
            {message}
          </p>
        ) : null}
        <Button variant="primary" type="submit" loading={busy} style={{ width: "100%" }}>
          Create my account
        </Button>
      </form>
    </div>
  );
}
