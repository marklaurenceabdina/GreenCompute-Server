import type { ReactNode } from "react";

export type NavItem = {
  label: string;
  to: string;
  end?: boolean;
  icon: (props: { size?: number }) => ReactNode;
  children?: NavItem[];
};

const I = ({ d, size = 20 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const GridIcon = ({ size = 20 }) => <I size={size} d="M3 3h8v8H3zM13 3h8v8h-8zM13 13h8v8h-8zM3 13h8v8H3z" />;
const MonitorIcon = ({ size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" />
  </svg>
);
// Example icon for a future group:
// const FileIcon = ({ size = 20 }) => <I size={size} d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6" />;

export const NAV: NavItem[] = [
  { label: "Overview", to: "/", end: true, icon: GridIcon },
  { label: "Devices", to: "/devices", icon: MonitorIcon },
  // Example expandable group (no group needed yet):
  // { label: "Reports", to: "/reports", icon: FileIcon, children: [
  //   { label: "Energy", to: "/reports/energy", icon: FileIcon },
  //   { label: "Carbon", to: "/reports/carbon", icon: FileIcon },
  // ] },
];
