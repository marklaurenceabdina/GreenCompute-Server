import { useEffect, useRef, useState } from "react";
import { clearApiKey, setApiKey } from "../api/client";
import { getSummary } from "../api/endpoints";

export function AuthGate({ onAuthed }: { onAuthed: () => void }) {
  const [key, setKey] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [caps, setCaps] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { input.current?.focus(); }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = key.trim();
    if (!trimmed) { setErr("Enter your admin API key."); return; }
    setBusy(true); setErr(null);
    try {
      setApiKey(trimmed);
      await getSummary();
      onAuthed();
    } catch (e: unknown) {
      clearApiKey();
      const msg = e instanceof Error ? e.message : "";
      if (msg.toLowerCase().includes("unauthorized") || msg.includes("401") || msg.includes("403")) {
        setErr("That key wasn't accepted. Check it and try again.");
      } else {
        setErr("Couldn't reach the server. Check your connection and try again.");
      }
    } finally { setBusy(false); }
  };

  return (
    <main className="auth-wrap">
      <form className="card auth-card" onSubmit={submit} noValidate>
        <div className="auth-logo" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10Z" />
            <path d="M2 21c0-3 1.9-5.4 5.1-6.4C9.6 13.8 12 13 14 11" />
          </svg>
        </div>
        <h1>GreenCompute Admin</h1>
        <p className="muted">Sign in to view energy and carbon measurements from registered workstations.</p>

        <label className="field" htmlFor="apikey">
          <span className="auth-label">Admin API key</span>
          <div className={err ? "pw has-error" : "pw"}>
            <input
              id="apikey"
              ref={input}
              name="apikey"
              type={show ? "text" : "password"}
              value={key}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={!!err}
              aria-describedby={err ? "login-error" : undefined}
              onChange={(e) => { setKey(e.target.value); if (err) setErr(null); }}
              onKeyUp={(e) => setCaps(e.getModifierState("CapsLock"))}
              onKeyDown={(e) => { if (e.key === "Enter") { /* form handles submit */ } }}
              placeholder="Paste your key"
            />
            <button type="button" className="pw-toggle" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide key" : "Show key"} aria-pressed={show}>
              {show ? "Hide" : "Show"}
            </button>
          </div>
        </label>

        {caps && <p className="hint">Caps Lock is on.</p>}
        {err && <p id="login-error" className="error-text" role="alert">{err}</p>}

        <button className="primary block" type="submit" disabled={busy}>
          {busy ? "Checking..." : "Sign in"}
        </button>

        <p className="muted small auth-note">The key stays in this browser tab and is cleared when you close it. Don't have one? Ask the system administrator.</p>
      </form>
    </main>
  );
}
