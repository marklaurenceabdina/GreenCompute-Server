import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

type CrumbContextValue = {
  label: string | undefined;
  setCrumbLabel: (label: string | undefined) => void;
};

const CrumbContext = createContext<CrumbContextValue | null>(null);

export function CrumbProvider({ children }: { children: React.ReactNode }) {
  const [label, setLabel] = useState<string | undefined>(undefined);
  const setCrumbLabel = useCallback((next: string | undefined) => setLabel(next), []);
  const value = useMemo(() => ({ label, setCrumbLabel }), [label, setCrumbLabel]);
  return <CrumbContext.Provider value={value}>{children}</CrumbContext.Provider>;
}

export function useCrumbContext() {
  const ctx = useContext(CrumbContext);
  if (!ctx) throw new Error("useCrumbContext must be used within CrumbProvider");
  return ctx;
}

export function useCrumbLabel(label: string | undefined) {
  const { setCrumbLabel } = useCrumbContext();
  useEffect(() => {
    setCrumbLabel(label);
    return () => setCrumbLabel(undefined);
  }, [label, setCrumbLabel]);
}
