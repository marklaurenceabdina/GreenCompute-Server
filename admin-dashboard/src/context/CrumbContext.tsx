import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

export type CrumbItem = { label: string; to?: string };

type CrumbContextValue = {
  items: CrumbItem[] | null;
  setCrumbs: (items: CrumbItem[] | null) => void;
};

const CrumbContext = createContext<CrumbContextValue | null>(null);

export function CrumbProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CrumbItem[] | null>(null);
  const setCrumbs = useCallback((next: CrumbItem[] | null) => setItems(next), []);
  const value = useMemo(() => ({ items, setCrumbs }), [items, setCrumbs]);
  return <CrumbContext.Provider value={value}>{children}</CrumbContext.Provider>;
}

export function useCrumbContext() {
  const ctx = useContext(CrumbContext);
  if (!ctx) throw new Error("useCrumbContext must be used within CrumbProvider");
  return ctx;
}

export function useBreadcrumbs(items: CrumbItem[]) {
  const { setCrumbs } = useCrumbContext();
  const itemsRef = useRef(items);
  itemsRef.current = items;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const key = JSON.stringify(items);
  useEffect(() => {
    setCrumbs(itemsRef.current);
    return () => setCrumbs(null);
  }, [key, setCrumbs]);
}
