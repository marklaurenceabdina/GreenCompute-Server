import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { getMeasurements, getSessionDetail } from "../api/endpoints";
import { useChartColors } from "../hooks/useChartColors";
import { useBreadcrumbs } from "../context/CrumbContext";
import { connectAdminEvents, type LiveStatus } from "../api/events";
import type { Measurement, MeasurementPage, SessionDetail } from "../api/types";
import { fmtDateTime, fmtDateTimeFull, fmtGrams, fmtWh, shortId } from "../lib/format";

type ChartMetric = "power" | "energy" | "cumulative";
type Tab = "overview" | "measurements";
type Cursor = { before_timestamp: string; before_id: number } | null;
type TablePage = { rows: Measurement[]; next: Cursor };
type ChartPoint = {
  id: number | null;
  time_ms: number;
  power_watts: number | null;
  energy_joules: number | null;
  interval_seconds: number | null;
  cumulative_wh: number | null;
  gap?: boolean;
};
type DisplayRow = Measurement & { cumulative_wh: number; co2e_mg: number; is_gap?: boolean };

const PAGE_SIZE = 200;
const METRICS: Array<[ChartMetric, string]> = [["power", "Power (W)"], ["energy", "Energy per sample (J)"], ["cumulative", "Cumulative energy (Wh)"]];
const METRIC_CONFIG: Record<ChartMetric, { key: keyof ChartPoint; label: string; heading: string; note: string }> = {
  power: { key: "power_watts", label: "W", heading: "CPU package power over time", note: "RAPL CPU package power (not whole-system wall power). Gaps indicate missing samples." },
  energy: { key: "energy_joules", label: "J", heading: "Energy per sample", note: "CPU package energy for each measurement interval (RAPL). Gaps indicate missing samples." },
  cumulative: { key: "cumulative_wh", label: "Wh", heading: "Cumulative energy", note: "Running total of energy per sample; ends at the session total shown above." },
};

function fmtDuration(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function fmtNum(value: number, digits = 2) {
  return Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: digits }) : "—";
}

function sameDay(a: string | null, b: string | null) {
  if (!a || !b) return false;
  const da = new Date(a); const db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

function fmtWindow(start: string | null, end: string | null) {
  if (!start && !end) return "-";
  if (start && end) {
    if (sameDay(start, end)) {
      const d = new Date(start);
      const day = d.toLocaleDateString([], { month: "short", day: "numeric" });
      const t1 = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      const t2 = new Date(end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      return `${day}, ${t1} → ${t2}`;
    }
    return `${fmtDateTime(start)} → ${fmtDateTime(end)}`;
  }
  return fmtDateTime(start || end);
}

function fmtAxisTime(ms: number, spanMs: number) {
  const d = new Date(ms);
  if (spanMs >= 24 * 60 * 60_000) return d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric" });
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function fmtRelativeSeconds(ms: number) {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m ago`;
}

function sortAsc(rows: Measurement[]) {
  return [...rows].sort((a, b) => {
    const t = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
    return t !== 0 ? t : a.id - b.id;
  });
}

function nextCursor(page: MeasurementPage): Cursor {
  return page.next_before_timestamp && page.next_before_id ? { before_timestamp: page.next_before_timestamp, before_id: page.next_before_id } : null;
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function csvCell(value: string | number) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function downloadCsv(filename: string, lines: string[]) {
  const blob = new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function SessionTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ payload?: ChartPoint }>; label?: number }) {
  const point = payload?.[0]?.payload;
  const time = typeof label === "number" ? label : point?.time_ms;
  if (!active || !point || point.gap || time == null) return null;
  return (
    <div className="chart-tooltip">
      <strong>{fmtDateTimeFull(new Date(time).toISOString())}</strong>
      <span>{fmtNum(point.power_watts ?? 0)} W CPU package power</span>
      <span>{fmtNum(point.energy_joules ?? 0)} J energy per sample</span>
      <span>{fmtNum(point.interval_seconds ?? 0, 1)} s interval</span>
      <span>{fmtNum(point.cumulative_wh ?? 0, 3)} Wh cumulative</span>
    </div>
  );
}

const VALID_TABS = new Set<Tab>(["overview", "measurements"]);
function readTab(value: string | null): Tab {
  return value && VALID_TABS.has(value as Tab) ? (value as Tab) : "overview";
}

export function SessionDetailPage() {
  const chartColors = useChartColors();
  const { deviceId = "", sessionId = "" } = useParams();
  const id = decodeURIComponent(deviceId);
  const sid = decodeURIComponent(sessionId);
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = readTab(searchParams.get("tab"));
  const setTab = useCallback((next: Tab) => {
    setSearchParams((prev) => {
      const sp = new URLSearchParams(prev);
      if (next === "overview") sp.delete("tab"); else sp.set("tab", next);
      return sp;
    }, { replace: true });
  }, [setSearchParams]);
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [live, setLive] = useState(true);
  const [liveStatus, setLiveStatus] = useState<LiveStatus>("disconnected");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [copyLabel, setCopyLabel] = useState("Copy");
  const [overviewMetric, setOverviewMetric] = useState<ChartMetric>("power");
  const [measurementsMetric, setMeasurementsMetric] = useState<ChartMetric>("cumulative");
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const [pages, setPages] = useState<TablePage[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [loadingTable, setLoadingTable] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [tableError, setTableError] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<number | null>(null);
  const [exportProgress, setExportProgress] = useState<string | null>(null);
  const refreshing = useRef(false);
  const tableRequestId = useRef(0);
  const pagesRef = useRef<TablePage[]>([]);
  const dragStart = useRef<number | null>(null);
  const dragMoved = useRef(false);

  pagesRef.current = pages;

  const deviceLabel = session?.device_name || "Device";
  const devicePath = `/devices/${encodeURIComponent(id)}`;
  useBreadcrumbs([
    { label: "Devices", to: "/devices" },
    { label: deviceLabel, to: devicePath },
    { label: "Sessions", to: `${devicePath}?tab=sessions` },
    { label: `Session ${shortId(sid)}` },
  ]);

  const load = useCallback(async (showLoading = false) => {
    if (refreshing.current) return;
    refreshing.current = true;
    if (showLoading) setLoading(true);
    setErr(null);
    try {
      const data = await getSessionDetail(id, sid);
      setSession(data);
      setUpdatedAt(Date.now());
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Failed to load session report");
    } finally {
      refreshing.current = false;
      setLoading(false);
    }
  }, [id, sid]);

  useEffect(() => { void load(true); }, [load]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const isActive = !!session?.is_active;
  useEffect(() => {
    if (!isActive || !live) { setLiveStatus("disconnected"); return; }
    const disconnect = connectAdminEvents(
      (event) => {
        if (event.device_id === id && event.session_ids?.includes(sid)) void load(false);
      },
      setLiveStatus,
    );
    return disconnect;
  }, [isActive, live, id, sid, load]);

  useEffect(() => {
    setPages([]);
    setPageIndex(0);
    setHighlightedId(null);
    setSelection(null);
    const currentRequest = ++tableRequestId.current;
    setLoadingTable(true);
    setTableError(null);
    void getMeasurements({ device_id: id, session_id: sid, limit: PAGE_SIZE }).then((page) => {
      if (currentRequest !== tableRequestId.current) return;
      setPages([{ rows: page.items, next: nextCursor(page) }]);
    }).catch((e: unknown) => {
      if (currentRequest === tableRequestId.current) setTableError(e instanceof Error ? e.message : "Failed to load measurements");
    }).finally(() => {
      if (currentRequest === tableRequestId.current) setLoadingTable(false);
    });
  }, [id, sid]);

  const totalJ = session?.total_energy_joules ?? 0;
  const measurementsAsc = useMemo(() => sortAsc(session?.measurements ?? []), [session]);

  const chartData = useMemo<ChartPoint[]>(() => {
    let cumulativeJ = 0;
    const base: ChartPoint[] = measurementsAsc.map((m) => {
      cumulativeJ += m.energy_joules;
      return {
        id: m.id,
        time_ms: new Date(m.timestamp).getTime(),
        power_watts: m.power_watts,
        energy_joules: m.energy_joules,
        interval_seconds: m.interval_seconds,
        cumulative_wh: cumulativeJ / 3600,
      };
    });
    if (base.length && Math.abs(cumulativeJ - totalJ) > 1e-6) {
      base[base.length - 1].cumulative_wh = totalJ / 3600;
    }
    if (base.length < 2) return base;
    const intervals = base.slice(1).map((p, i) => Math.max(1, p.time_ms - base[i].time_ms)).sort((a, b) => a - b);
    const med = intervals[Math.floor(intervals.length / 2)] || 1000;
    const gapMs = Math.max(med * 3, 5000);
    const out: ChartPoint[] = [];
    for (let i = 0; i < base.length; i += 1) {
      out.push(base[i]);
      const next = base[i + 1];
      if (next && next.time_ms - base[i].time_ms > gapMs) {
        out.push({ id: null, time_ms: base[i].time_ms + med, power_watts: null, energy_joules: null, interval_seconds: null, cumulative_wh: base[i].cumulative_wh, gap: true });
      }
    }
    return out;
  }, [measurementsAsc, totalJ]);

  const axisTimes = chartData.filter((p) => !p.gap).map((p) => p.time_ms);
  const spanMs = axisTimes.length > 1 ? axisTimes[axisTimes.length - 1] - axisTimes[0] : 0;
  const axisTicks = axisTimes.length <= 7 ? axisTimes : Array.from({ length: 6 }, (_, i) => axisTimes[Math.round((i * (axisTimes.length - 1)) / 5)]);
  const peak = useMemo(() => {
    let best: ChartPoint | null = null;
    for (const p of chartData) {
      if (p.gap || p.id == null || p.power_watts == null) continue;
      if (!best || (p.power_watts ?? -1) > (best.power_watts ?? -1)) best = p;
    }
    return best;
  }, [chartData]);
  const emissionFactor = session?.measurements?.[0]?.emission_factor;
  const updatedLabel = updatedAt ? fmtRelativeSeconds(now - updatedAt) : "-";
  const chartMetric = tab === "overview" ? overviewMetric : measurementsMetric;
  const setChartMetric = useCallback((next: ChartMetric) => {
    if (tab === "overview") setOverviewMetric(next); else setMeasurementsMetric(next);
  }, [tab]);
  const metricConfig = METRIC_CONFIG[chartMetric];

  const selectionStats = useMemo(() => {
    if (!selection) return null;
    const rows = chartData.filter((p) => p.id != null && p.time_ms >= selection.start && p.time_ms <= selection.end);
    if (!rows.length) return null;
    const energyJ = rows.reduce((sum, p) => sum + (p.energy_joules ?? 0), 0);
    const duration = rows.reduce((sum, p) => sum + (p.interval_seconds ?? 0), 0);
    return { energyWh: energyJ / 3600, avgPower: duration > 0 ? energyJ / duration : 0, duration, count: rows.length };
  }, [selection, chartData]);

  const loadMore = useCallback(async () => {
    const current = pagesRef.current;
    const last = current[current.length - 1];
    if (!last?.next || loadingMore) return;
    const currentRequest = tableRequestId.current;
    setLoadingMore(true);
    setTableError(null);
    try {
      const page = await getMeasurements({ device_id: id, session_id: sid, limit: PAGE_SIZE, ...last.next });
      if (currentRequest !== tableRequestId.current) return;
      setPages((prev) => [...prev, { rows: page.items, next: nextCursor(page) }]);
      setPageIndex(current.length);
    } catch (e: unknown) {
      if (currentRequest === tableRequestId.current) setTableError(e instanceof Error ? e.message : "Failed to load more measurements");
    } finally {
      if (currentRequest === tableRequestId.current) setLoadingMore(false);
    }
  }, [id, sid, loadingMore]);

  const ensureRowLoaded = useCallback(async (rowId: number) => {
    let current = pagesRef.current;
    let foundIndex = current.findIndex((p) => p.rows.some((r) => r.id === rowId));
    let guard = 0;
    while (foundIndex < 0 && current[current.length - 1]?.next && guard < 100) {
      guard += 1;
      const last = current[current.length - 1];
      const page = await getMeasurements({ device_id: id, session_id: sid, limit: PAGE_SIZE, ...last.next });
      const nextPages = [...current, { rows: page.items, next: nextCursor(page) }];
      current = nextPages;
      setPages(nextPages);
      foundIndex = nextPages.findIndex((p) => p.rows.some((r) => r.id === rowId));
      if (!page.items.length) break;
    }
    if (foundIndex >= 0) setPageIndex(foundIndex);
  }, [id, sid]);

  const handlePointClick = useCallback((rowId: number) => {
    setHighlightedId(rowId);
    if (tab !== "measurements") setTab("measurements");
    void ensureRowLoaded(rowId);
  }, [tab, setTab, ensureRowLoaded]);

  const newerPagesEnergy = useMemo(() => pages.slice(pageIndex + 1).reduce((sum, p) => sum + p.rows.reduce((s, r) => s + r.energy_joules, 0), 0), [pages, pageIndex]);
  const displayRows = useMemo<DisplayRow[]>(() => {
    const rows = [...(pages[pageIndex]?.rows ?? [])].sort((a, b) => {
      const t = new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
      return t !== 0 ? t : b.id - a.id;
    });
    const med = median(rows.map((r) => r.interval_seconds));
    let newerJ = newerPagesEnergy;
    return rows.map((r) => {
      const row: DisplayRow = { ...r, cumulative_wh: (totalJ - newerJ) / 3600, co2e_mg: r.carbon_emissions * 1_000_000 };
      newerJ += r.energy_joules;
      if (med > 0 && r.interval_seconds > med * 2) row.is_gap = true;
      return row;
    });
  }, [pages, pageIndex, newerPagesEnergy, totalJ]);

  const loadedRows = useMemo(() => pages.flatMap((p) => p.rows), [pages]);
  const loadedEnergyJ = useMemo(() => loadedRows.reduce((sum, r) => sum + r.energy_joules, 0), [loadedRows]);
  const diffJ = loadedEnergyJ - totalJ;
  const totalSamples = session?.sample_count ?? 0;
  const hasMorePages = !!pages[pages.length - 1]?.next;

  useEffect(() => {
    if (tab !== "measurements" || highlightedId == null) return;
    const el = document.getElementById(`session-measurement-${highlightedId}`);
    if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [tab, highlightedId, displayRows]);

  const exportSessionCsv = async () => {
    if (exportProgress) return;
    setExportProgress("Fetching page 1…");
    const all: Measurement[] = [];
    let cursor: Cursor = null;
    let pageNo = 0;
    try {
      do {
        pageNo += 1;
        const page: MeasurementPage = await getMeasurements({ device_id: id, session_id: sid, limit: PAGE_SIZE, ...(cursor ?? {}) });
        all.push(...page.items);
        setExportProgress(`Fetching page ${pageNo}… (${all.length.toLocaleString()} rows)`);
        cursor = nextCursor(page);
      } while (cursor);
      const asc = sortAsc(all);
      let cumulativeJ = 0;
      const lines = ["timestamp,interval_seconds,energy_joules,power_watts,co2e_mg,cumulative_wh"];
      for (const row of asc) {
        cumulativeJ += row.energy_joules;
        lines.push([row.timestamp, row.interval_seconds, row.energy_joules, row.power_watts, row.carbon_emissions * 1_000_000, cumulativeJ / 3600].map(csvCell).join(","));
      }
      downloadCsv(`session-${shortId(sid, 10).replace(/[^\w-]/g, "") || "export"}-measurements.csv`, lines);
    } catch (e: unknown) {
      setTableError(e instanceof Error ? e.message : "CSV export failed");
    } finally {
      setExportProgress(null);
    }
  };

  const copySessionId = async () => {
    try {
      await navigator.clipboard.writeText(sid);
      setCopyLabel("Copied");
      window.setTimeout(() => setCopyLabel("Copy"), 1500);
    } catch {
      setCopyLabel("Copy failed");
      window.setTimeout(() => setCopyLabel("Copy"), 1800);
    }
  };

  const chartCard = (
    <div className="card chart-card">
      <div className="row-between chart-heading">
        <div>
          <h3>{metricConfig.heading}</h3>
          <p className="muted small">{metricConfig.note}</p>
        </div>
        <div className="seg small-seg" role="group" aria-label="Chart metric">
          {METRICS.map(([key, label]) => <button key={key} type="button" className={chartMetric === key ? "on" : ""} onClick={() => setChartMetric(key)}>{label}</button>)}
        </div>
      </div>
      <div className="chart-wrap">
        {chartData.filter((p) => !p.gap).length === 0 ? (
          <div className="empty-state">No measurements in this session.</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={chartData}
              margin={{ top: 10, right: 14, left: 4, bottom: 0 }}
              onClick={(state) => {
                if (dragMoved.current) { dragMoved.current = false; return; }
                const point = (state as { activePayload?: Array<{ payload?: ChartPoint }> })?.activePayload?.[0]?.payload;
                if (point?.id != null) handlePointClick(point.id);
              }}
              onMouseDown={(state) => {
                const label = (state as { activeLabel?: unknown })?.activeLabel;
                if (typeof label === "number") { dragStart.current = label; dragMoved.current = false; setSelection(null); }
              }}
              onMouseMove={(state) => {
                const label = (state as { activeLabel?: unknown })?.activeLabel;
                if (dragStart.current != null && typeof label === "number" && label !== dragStart.current) {
                  dragMoved.current = true;
                  setSelection({ start: Math.min(dragStart.current, label), end: Math.max(dragStart.current, label) });
                }
              }}
              onMouseUp={() => { dragStart.current = null; }}
              onMouseLeave={() => { dragStart.current = null; }}
            >
              <defs>
                <linearGradient id="sessionPowerFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={chartColors.series1} stopOpacity={0.24} />
                  <stop offset="95%" stopColor={chartColors.series1} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke={chartColors.grid} strokeDasharray="3 4" />
              <XAxis dataKey="time_ms" type="number" scale="time" domain={axisTimes.length === 1 ? [axisTimes[0] - 30_000, axisTimes[0] + 30_000] : ["dataMin", "dataMax"]} ticks={axisTicks} interval={0} tickFormatter={(value: number) => fmtAxisTime(value, spanMs)} tick={{ fontSize: 11, fill: chartColors.tick }} minTickGap={24} />
              <YAxis tick={{ fontSize: 11, fill: chartColors.tick }} width={60} domain={[0, "auto"]} label={{ value: metricConfig.label, angle: -90, position: "insideLeft", fill: chartColors.tick, fontSize: 11 }} />
              <Tooltip content={<SessionTooltip />} cursor={{ stroke: chartColors.grid }} />
              {selection && <ReferenceArea x1={selection.start} x2={selection.end} strokeOpacity={0.3} fill={chartColors.series2} fillOpacity={0.15} />}
              <Area type="monotone" dataKey={metricConfig.key} stroke={chartColors.series1} strokeWidth={2} fill="url(#sessionPowerFill)" dot={false} activeDot={{ r: 4 }} connectNulls={false} isAnimationActive={false} />
              {chartMetric === "power" && peak && <ReferenceDot x={peak.time_ms} y={peak.power_watts ?? 0} r={4} fill={chartColors.series2} stroke={chartColors.tooltipBg} strokeWidth={2} ifOverflow="discard" />}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
      <div className="row-between chart-foot">
        {chartMetric === "power" && peak ? <span className="muted small">Peak {fmtNum(peak.power_watts ?? 0)} W at <span title={fmtDateTimeFull(new Date(peak.time_ms).toISOString())}>{fmtDateTime(new Date(peak.time_ms).toISOString())}</span></span> : <span className="muted small">Click a point to jump to its row · drag to select a window</span>}
        {selectionStats && (
          <span className="selection-summary">Selection ({selectionStats.count} samples, {fmtDuration(selectionStats.duration)}): <strong>{fmtWh(selectionStats.energyWh)}</strong> · {fmtNum(selectionStats.avgPower)} W avg <button type="button" className="link-btn" onClick={() => setSelection(null)}>Clear</button></span>
        )}
      </div>
    </div>
  );

  return (
    <div className="page">
      <div className="page-head session-report-head">
        <div className="session-head-main">
          <p className="eyebrow">Energy report</p>
          <h2>Session Energy Report</h2>
          <div className="session-subline">
            <Link className="session-device-link" to={devicePath}>{deviceLabel}</Link>
            {session && (() => {
              const interrupted = session.status === "interrupted";
              const label = session.is_active ? "Active" : interrupted ? "Recovered (interrupted)" : "Ended";
              const tone = session.is_active ? "reporting" : interrupted ? "delayed" : "offline";
              const dot = session.is_active ? "ok" : interrupted ? "warn" : "idle";
              const title = session.end_reason ? `End reason: ${session.end_reason}` : label;
              return <span className={`status-badge ${tone}`} title={title}><span className={`dot ${dot}`} aria-hidden="true" />{label}</span>;
            })()}
            <span className="id-chip session-id-chip" title={sid}>
              <span className="mono">{shortId(sid, 10)}</span>
              <button type="button" className="copy-button" onClick={() => void copySessionId()} aria-label="Copy session ID">{copyLabel}</button>
            </span>
          </div>
        </div>
        <div className="device-tools session-tools">
          {session?.is_active ? (
            <>
              <label className="live-toggle" title={liveStatus === "connected" ? "Live updates connected" : "Live updates disconnected"}>
                <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />
                <span className={live && liveStatus === "connected" ? "live-indicator active" : "live-indicator"} />Live
              </label>
              <span className="muted small">Updated {updatedLabel}</span>
              <button type="button" className="button-secondary" onClick={() => void load(true)}>Refresh</button>
            </>
          ) : (
            <>
              <span className="muted small">Ended {fmtDateTime(session?.ended_at)}</span>
              <button type="button" className="button-secondary" onClick={() => void load(true)}>Refresh</button>
            </>
          )}
        </div>
      </div>

      <div className="detail-tabs-row">
        <div className="detail-tabs" role="tablist" aria-label="Session report sections">
          {([["overview", "Overview"], ["measurements", "Measurements"]] as Array<[Tab, string]>).map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>{label}</button>)}
        </div>
        {session && <span className="range-caption">{session.sample_count.toLocaleString()} samples · {fmtDuration(session.duration_seconds)}</span>}
      </div>

      {err && (
        <div className="card error" role="alert">
          <p className="error-text" style={{ margin: 0 }}>Could not load this session report.</p>
          <p className="muted small" style={{ marginTop: 6 }}>{err}</p>
          <button type="button" className="button-secondary" style={{ marginTop: 10 }} onClick={() => void load(true)}>Retry</button>
        </div>
      )}

      {loading && !session && (
        <>
          <div className="grid4 session-kpis" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <div className="card stat compact-stat skeleton-card" key={i}>
                <div className="skeleton skeleton-line short" />
                <div className="skeleton skeleton-value" />
                <div className="skeleton skeleton-line" />
              </div>
            ))}
          </div>
          <div className="card chart-card" aria-hidden="true">
            <div className="skeleton skeleton-line short" style={{ width: 220 }} />
            <div className="skeleton skeleton-chart" />
          </div>
        </>
      )}

      {!loading && !err && !session && (
        <div className="card empty-state">
          <h3>Session not found</h3>
          <p className="muted">This session may have been removed or the link is incorrect.</p>
          <Link className="button-link secondary" to={`${devicePath}?tab=sessions`}>Back to Sessions</Link>
        </div>
      )}

      {session && tab === "overview" && (
        <>
          <div className="grid4 session-kpis">
            <div className="card stat compact-stat">
              <div className="label">Duration</div>
              <div className="value" title={`${fmtDateTimeFull(session.started_at)} → ${fmtDateTimeFull(session.ended_at)}`}>{fmtDuration(session.duration_seconds)}</div>
              <div className="stat-sub" title={`${fmtDateTimeFull(session.started_at)} → ${fmtDateTimeFull(session.ended_at)}`}>{fmtWindow(session.started_at, session.ended_at)} · {session.sample_count.toLocaleString()} samples</div>
            </div>
            <div className="card stat compact-stat">
              <div className="label">CPU package energy</div>
              <div className="value">{fmtWh(session.total_energy_joules / 3600)}</div>
              <div className="stat-sub">{fmtNum(session.total_energy_joules)} J · RAPL only</div>
            </div>
            <div className="card stat compact-stat">
              <div className="label">Avg / peak power</div>
              <div className="value">{session.avg_power_watts.toFixed(2)} <span>W avg</span></div>
              <div className="stat-sub">Peak {session.peak_power_watts.toFixed(2)} W</div>
            </div>
            <div className="card stat compact-stat">
              <div className="label">Estimated CO2e</div>
              <div className="value">{fmtGrams(session.total_co2e_grams)}</div>
              <div className="stat-sub">{typeof emissionFactor === "number" ? `Factor ${emissionFactor} kg CO2e/kWh` : "Operational estimate"}</div>
            </div>
          </div>
          {chartCard}
        </>
      )}

      {session && tab === "measurements" && (
        <>
          <div className="compact-session-chart">{chartCard}</div>
          <section className="card table-card">
            <div className="row-between table-heading">
              <div>
                <h3>Measurements</h3>
                <p className="muted small">Showing {displayRows.length.toLocaleString()} of {totalSamples.toLocaleString()} · {pageIndex + 1} of {Math.max(1, pages.length)} loaded {pages.length === 1 ? "page" : "pages"}. Click a chart point to highlight its row.</p>
              </div>
              <div className="row">
                <button type="button" className="button-secondary" disabled={pageIndex === 0} onClick={() => setPageIndex((i) => Math.max(0, i - 1))}>Previous page</button>
                <button type="button" className="button-secondary" disabled={!hasMorePages || loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Load more"}</button>
                <button type="button" className="button-secondary" disabled={!!exportProgress} onClick={() => void exportSessionCsv()}>{exportProgress ?? "Export CSV (this session)"}</button>
              </div>
            </div>
            {tableError && <div className="note error" role="alert">{tableError}</div>}
            {loadingTable ? (
              <div className="empty-state">Loading measurements…</div>
            ) : (
              <div className="table-scroll session-table-scroll">
                <table className="compact-table session-measurements-table">
                  <thead><tr><th>Time</th><th className="numeric">Interval (s)</th><th className="numeric">Energy (J)</th><th className="numeric">Power (W)</th><th className="numeric">CO₂e (mg)</th><th className="numeric">Cumulative (Wh)</th></tr></thead>
                  <tbody>
                    {displayRows.map((row) => <tr key={row.id} id={`session-measurement-${row.id}`} className={`${highlightedId === row.id ? "row-highlight" : ""} ${row.is_gap ? "row-gap" : ""}`}>
                      <td>{fmtDateTimeFull(row.timestamp)}{row.is_gap && <span className="gap-badge" title={`Interval ${fmtNum(row.interval_seconds, 1)} s exceeds 2× median`}>gap</span>}</td>
                      <td className="numeric">{fmtNum(row.interval_seconds, 1)}</td>
                      <td className="numeric">{fmtNum(row.energy_joules, 3)}</td>
                      <td className="numeric">{fmtNum(row.power_watts)}</td>
                      <td className="numeric">{fmtNum(row.co2e_mg, 2)}</td>
                      <td className="numeric">{fmtNum(row.cumulative_wh, 4)}</td>
                    </tr>)}
                    {!displayRows.length && <tr><td colSpan={6} className="empty-table">No measurements in this session.</td></tr>}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted small reconciliation">Reconciliation: {loadedRows.length.toLocaleString()} of {totalSamples.toLocaleString()} samples · Σ energy {fmtNum(loadedEnergyJ, 2)} J vs session {fmtNum(totalJ, 2)} J · difference {diffJ >= 0 ? "+" : ""}{fmtNum(diffJ, 2)} J</p>
          </section>
        </>
      )}
    </div>
  );
}
