import { useState } from "react";
import { setApiKey } from "../api/client";
import { getSummary } from "../api/endpoints";

export function AuthGate({ onAuthed }: { onAuthed: () => void }) {
  const [key, setKey] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      setApiKey(key);
      await getSummary();
      onAuthed();
    } catch (e: any) {
      setErr(e?.message || "Authentication failed");
    } finally { setBusy(false); }
  };

  return (
    <div className="auth-wrap">
      <form className="card auth-card" onSubmit={submit}>
        <h1>GreenCompute Admin</h1>
        <p className="muted">Enter the admin API key to view centralized CPU package energy measurements.</p>
        <label>Admin API key
          <input type="password" value={key} onChange={e => setKey(e.target.value)} autoFocus />
        </label>
        {err && <div className="error">{err}</div>}
        <button type="submit" disabled={busy || !key.trim()}>{busy ? "Checking..." : "Sign in"}</button>
        <p className="muted small">Key is stored in sessionStorage for this browser session only.</p>
      </form>
    </div>
  );
}
