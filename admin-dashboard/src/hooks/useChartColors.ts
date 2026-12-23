import { useEffect, useState } from "react";

export type ChartColors = {
  grid: string; tick: string; tooltipBg: string; tooltipBorder: string; cursor: string;
  series1: string; series2: string; series3: string; text: string; muted: string;
};

const FALLBACKS: ChartColors = {
  grid: "var(--chart-grid)",
  tick: "var(--chart-tick)",
  tooltipBg: "var(--chart-tooltip-bg)",
  tooltipBorder: "var(--chart-tooltip-border)",
  cursor: "var(--chart-cursor)",
  series1: "var(--chart-1)",
  series2: "var(--chart-2)",
  series3: "var(--chart-3)",
  text: "var(--text)",
  muted: "var(--text-muted)",
};

function read(): ChartColors {
  const s = getComputedStyle(document.documentElement);
  const v = (name: string) => s.getPropertyValue(name).trim() || FALLBACKS[name as keyof ChartColors];
  return {
    grid: v("--chart-grid"),
    tick: v("--chart-tick"),
    tooltipBg: v("--chart-tooltip-bg"),
    tooltipBorder: v("--chart-tooltip-border"),
    cursor: v("--chart-cursor"),
    series1: v("--chart-1"),
    series2: v("--chart-2"),
    series3: v("--chart-3"),
    text: v("--text"),
    muted: v("--text-muted"),
  };
}

export function useChartColors(): ChartColors {
  const [colors, setColors] = useState<ChartColors>(() => {
    if (typeof document === "undefined") return FALLBACKS;
    return read();
  });
  useEffect(() => {
    const update = () => setColors(read());
    update();
    const obs = new MutationObserver(update);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
    const mql = window.matchMedia?.("(prefers-color-scheme: dark)");
    mql?.addEventListener?.("change", update);
    return () => { obs.disconnect(); mql?.removeEventListener?.("change", update); };
  }, []);
  return colors;
}
