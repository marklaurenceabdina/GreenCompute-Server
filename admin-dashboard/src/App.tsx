import { useEffect, useState } from "react";
import { Link, NavLink, Route, Routes } from "react-router-dom";
import { AuthGate } from "./auth/AuthGate";
import { clearApiKey, getApiKey } from "./api/client";
import { OverviewPage } from "./pages/OverviewPage";
import { DevicesPage } from "./pages/DevicesPage";
import { DeviceDetailPage } from "./pages/DeviceDetailPage";
import { SessionDetailPage } from "./pages/SessionDetailPage";

export default function App() {
  const [authed, setAuthed] = useState<boolean>(!!getApiKey());
  useEffect(() => { setAuthed(!!getApiKey()); }, []);

  if (!authed) return <AuthGate onAuthed={() => setAuthed(true)} />;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">GreenCompute<br /><span className="muted small">Admin Dashboard</span></div>
        <nav>
          <NavLink to="/" end>Overview</NavLink>
          <NavLink to="/devices">Devices</NavLink>
        </nav>
        <div className="sidebar-foot">
          <div className="muted small">Central server data</div>
          <button className="ghost" onClick={() => { clearApiKey(); setAuthed(false); }}>Sign out</button>
        </div>
      </aside>
      <main className="main">
        <Routes>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/devices" element={<DevicesPage />} />
          <Route path="/devices/:deviceId" element={<DeviceDetailPage />} />
          <Route path="/devices/:deviceId/sessions/:sessionId" element={<SessionDetailPage />} />
          <Route path="*" element={<div className="card"><p>Not found. <Link to="/">Go home</Link></p></div>} />
        </Routes>
      </main>
    </div>
  );
}
