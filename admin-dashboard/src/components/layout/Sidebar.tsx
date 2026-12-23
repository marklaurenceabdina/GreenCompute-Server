import { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { NAV, type NavItem } from "./nav";

function LeafIcon({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return <span className="nav-icon"><Icon size={20} /></span>;
}

export function Sidebar({ collapsed, onSignOut }: { collapsed: boolean; onSignOut: () => void }) {
  const location = useLocation();
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    NAV.forEach((item) => {
      if (item.children?.some((c) => location.pathname.startsWith(c.to))) {
        setOpenGroups((s) => (s[item.label] ? s : { ...s, [item.label]: true }));
      }
    });
  }, [location.pathname]);

  return (
    <aside className={collapsed ? "sidebar collapsed" : "sidebar"}>
      <div className="sidebar-top">
        <div className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10Z" />
            <path d="M2 21c0-3 1.9-5.4 5.1-6.4C9.6 13.8 12 13 14 11" />
          </svg>
        </div>
        <div className="brand-text">
          <div className="brand-name">GreenCompute</div>
          <div className="brand-sub">Admin Dashboard</div>
        </div>
      </div>

      <div className="sidebar-section">MENU</div>
      <nav className="sidebar-nav" aria-label="Main">
        {NAV.map((item) => {
          if (item.children && item.children.length) {
            const isOpen = !!openGroups[item.label];
            const childActive = item.children.some((c) => location.pathname === c.to || location.pathname.startsWith(c.to + "/"));
            const target = item.children[0].to;
            if (collapsed) {
              return (
                <NavLink key={item.label} to={target} className={({ isActive }) => "nav-item" + (isActive || childActive ? " active" : "")} title={item.label} aria-label={item.label}>
                  <LeafIcon item={item} />
                  <span className="nav-label">{item.label}</span>
                </NavLink>
              );
            }
            return (
              <div key={item.label} className="nav-group">
                <button type="button" className={"nav-item nav-group-btn" + (childActive ? " active" : "")} aria-expanded={isOpen} aria-controls={`group-${item.label}`} onClick={() => setOpenGroups((s) => ({ ...s, [item.label]: !s[item.label] }))} title={item.label}>
                  <LeafIcon item={item} />
                  <span className="nav-label">{item.label}</span>
                  <svg className={"nav-chevron" + (isOpen ? " open" : "")} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                </button>
                {isOpen && (
                  <div id={`group-${item.label}`} className="nav-children">
                    {item.children.map((child) => (
                      <NavLink key={child.to} to={child.to} end={child.end} className={({ isActive }) => "nav-item nav-child" + (isActive ? " active" : "")}>
                        <span className="nav-child-dot" aria-hidden="true" />
                        <span className="nav-label">{child.label}</span>
                      </NavLink>
                    ))}
                  </div>
                )}
              </div>
            );
          }
          return (
            <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => "nav-item" + (isActive ? " active" : "")} title={collapsed ? item.label : undefined} aria-label={item.label}>
              <LeafIcon item={item} />
              <span className="nav-label">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="sidebar-foot">
        <div className="sidebar-foot-label">Central server data</div>
        <button className="nav-item signout-btn" onClick={onSignOut} title={collapsed ? "Sign out" : undefined} aria-label="Sign out">
          <span className="nav-icon" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" x2="9" y1="12" y2="12" /></svg>
          </span>
          <span className="nav-label">Sign out</span>
        </button>
      </div>
    </aside>
  );
}
