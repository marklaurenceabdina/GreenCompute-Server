import { useEffect, useState } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { AuthGate } from "./auth/AuthGate";
import { clearApiKey, getApiKey } from "./api/client";
import { CrumbProvider } from "./context/CrumbContext";
import { Sidebar } from "./components/layout/Sidebar";
import { TopBar } from "./components/layout/TopBar";
import { OverviewPage } from "./pages/OverviewPage";
import { DevicesPage } from "./pages/DevicesPage";
import { DeviceDetailPage } from "./pages/DeviceDetailPage";
import { SessionDetailPage } from "./pages/SessionDetailPage";

const SIDEBAR_KEY = "gc.sidebar.collapsed";

function readCollapsed(): boolean {
  try {
    const raw = localStorage.getItem(SIDEBAR_KEY);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {}
  return typeof window !== "undefined" && window.innerWidth < 800;
}

function NotFoundPage() {
  return (
    <div className="page">
      <div className="card notfound-card">
        <p className="eyebrow">404</p>
        <h2>Page not found</h2>
        <p className="muted">The page you requested does not exist or the link is outdated.</p>
        <div className="row">
          <Link className="button-link" to="/devices">Go to Devices</Link>
          <Link className="button-link secondary" to="/">Go to Overview</Link>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [authed, setAuthed] = useState<boolean>(!!getApiKey());
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsed);

  useEffect(() => { setAuthed(!!getApiKey()); }, []);
  useEffect(() => {
    try { localStorage.setItem(SIDEBAR_KEY, String(collapsed)); } catch {}
  }, [collapsed]);

  if (!authed) return <AuthGate onAuthed={() => setAuthed(true)} />;

  const signOut = () => { clearApiKey(); setAuthed(false); };

  return (
    <CrumbProvider>
      <div className={collapsed ? "app collapsed" : "app"}>
        <Sidebar collapsed={collapsed} onSignOut={signOut} />
        <div className="app-main">
          <TopBar collapsed={collapsed} onToggleSidebar={() => setCollapsed((v) => !v)} />
          <main className="main">
            <Routes>
              <Route path="/" element={<OverviewPage />} />
              <Route path="/devices" element={<DevicesPage />} />
              <Route path="/devices/:deviceId" element={<DeviceDetailPage />} />
              <Route path="/devices/:deviceId/sessions/:sessionId" element={<SessionDetailPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </main>
        </div>
      </div>
    </CrumbProvider>
  );
}
