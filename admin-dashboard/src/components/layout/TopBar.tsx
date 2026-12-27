import { useEffect, useState } from "react";
import { Link, matchPath, useLocation } from "react-router-dom";
import { useCrumbContext, type CrumbItem } from "../../context/CrumbContext";

type ThemePref = "system" | "light" | "dark";

const KNOWN_ROUTE_PATTERNS = ["/", "/devices", "/devices/:deviceId", "/devices/:deviceId/sessions/:sessionId"];

function isKnownRoute(path: string): boolean {
  const pathname = path.split(/[?#]/, 1)[0] || "/";
  return KNOWN_ROUTE_PATTERNS.some((pattern) => matchPath({ path: pattern, end: true }, pathname));
}

function useThemePref() {
  const [pref, setPref] = useState<ThemePref>(() => (localStorage.getItem("gc.theme") as ThemePref) || "system");
  useEffect(() => {
    const apply = () => {
      const dark = pref === "dark" || (pref === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
    };
    apply();
    localStorage.setItem("gc.theme", pref);
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => { if (pref === "system") apply(); };
    mql.addEventListener?.("change", onChange);
    return () => mql.removeEventListener?.("change", onChange);
  }, [pref]);
  return { pref, setPref };
}

function fallbackCrumbs(pathname: string): CrumbItem[] {
  if (pathname === "/devices") return [{ label: "Devices" }];
  return [{ label: "Overview" }];
}

function CrumbLabel({ label }: { label: string }) {
  if (label) return <>{label}</>;
  return <span className="crumb-skel" aria-label="Loading" role="status" />;
}

function Breadcrumbs() {
  const location = useLocation();
  const { items } = useCrumbContext();
  const crumbs = items && items.length > 0 ? items : fallbackCrumbs(location.pathname);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    for (const crumb of crumbs) {
      if (crumb.to && !isKnownRoute(crumb.to)) {
        console.warn(`[breadcrumbs] crumb link does not match a known route: "${crumb.to}" (${crumb.label})`);
      }
    }
  }, [crumbs]);

  return (
    <nav aria-label="Breadcrumb" className="breadcrumbs">
      <ol>
        {crumbs.map((crumb, i) => {
          const current = i === crumbs.length - 1 || !crumb.to;
          return (
            <li key={`${crumb.to ?? "current"}:${crumb.label}:${i}`} className="crumb-item">
              {i > 0 && (
                <span className="crumb-sep" aria-hidden="true">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m9 18 6-6-6-6" /></svg>
                </span>
              )}
              {current ? (
                <span className="crumb-current" aria-current="page" title={crumb.label || undefined}>
                  <CrumbLabel label={crumb.label} />
                </span>
              ) : (
                <Link to={crumb.to!} className="crumb-link" title={crumb.label || undefined}>
                  <CrumbLabel label={crumb.label} />
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function ThemeControl() {
  const { pref, setPref } = useThemePref();
  const options: { value: ThemePref; label: string; icon: React.ReactElement }[] = [
    { value: "system", label: "System theme", icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8"/></svg> },
    { value: "light", label: "Light theme", icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg> },
    { value: "dark", label: "Dark theme", icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 3a7.5 7.5 0 1 0 9 9A9 9 0 1 1 12 3Z"/></svg> },
  ];
  return (
    <div className="theme-control" role="group" aria-label="Color theme">
      {options.map((o) => (
        <button key={o.value} type="button" className={pref === o.value ? "theme-btn active" : "theme-btn"} aria-pressed={pref === o.value} aria-label={o.label} title={o.label} onClick={() => setPref(o.value)}>
          {o.icon}
        </button>
      ))}
    </div>
  );
}

export function TopBar({ collapsed, onToggleSidebar }: { collapsed: boolean; onToggleSidebar: () => void }) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <button type="button" className="sidebar-toggle" onClick={onToggleSidebar} aria-expanded={!collapsed} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {collapsed ? <path d="m9 18 6-6-6-6" /> : <path d="m15 18-6-6 6-6" />}
          </svg>
        </button>
        <span className="topbar-divider" aria-hidden="true" />
        <Breadcrumbs />
      </div>
      <div className="topbar-right">
        <ThemeControl />
      </div>
    </header>
  );
}
