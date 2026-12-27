import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { getDeviceFilterOptions, getSummary, getTimeseries, queryDevices } from "../api/endpoints";
import { connectAdminEvents, type LiveStatus } from "../api/events";
import type { Device, DeviceFilterOptions, Summary, TimeseriesPoint } from "../api/types";
import { FilterBar } from "../components/FilterBar";
import { useChartColors } from "../hooks/useChartColors";
import { ReportView } from "../components/ReportView";
import { downloadText, filtersToSearchParams, fmtRangeLabel, parseFilters, resolveRange, toCsv } from "../lib/filters";
import { ago, fmtDate, fmtGrams, fmtWh } from "../lib/format";
import { useBreadcrumbs } from "../context/CrumbContext";

function fmtKwh(kwh: number) { return fmtWh(kwh * 1000); }
type Opt = { value: string; count: number };
const FIELDS = { department: "department", pc_group: "pc_group", location: "location" } as const;
function matches(d: Device, f: ReturnType<typeof parseFilters>, ignore?: keyof typeof FIELDS | "status") {
  const q = f.q.trim().toLowerCase();
  return (!q || [d.device_name, d.device_id, d.department, d.pc_group, d.location].some(s => (s || "").toLowerCase().includes(q)))
    && (ignore === "department" || !f.department.length || f.department.includes(d.department))
    && (ignore === "pc_group" || !f.pc_group.length || f.pc_group.includes(d.pc_group))
    && (ignore === "location" || !f.location.length || f.location.includes(d.location))
    && (ignore === "status" || !f.status.length || f.status.includes(d.status));
}
function optsFor(key: keyof typeof FIELDS, base: Device[], f: ReturnType<typeof parseFilters>): Opt[] {
  const counts = new Map<string, number>();
  for (const d of base.filter(d => matches(d, f, key))) { const v = (d as any)[FIELDS[key]] || ""; if (!v) continue; counts.set(v, (counts.get(v) ?? 0) + 1); }
  for (const v of f[key]) if (v && !counts.has(v)) counts.set(v, 0);
  return [...counts.entries()].map(([value, count]) => ({ value, count })).sort((a,b)=>a.value.localeCompare(b.value));
}
function statusOpts(base: Device[], f: ReturnType<typeof parseFilters>): Opt[] {
  const counts = new Map<string, number>([["reporting",0],["delayed",0],["offline",0]]);
  for (const d of base.filter(d => matches(d, f, "status"))) counts.set(d.status, (counts.get(d.status) ?? 0) + 1);
  return [...counts.entries()].map(([value,count])=>({value,count}));
}

export function OverviewPage() {
  useBreadcrumbs([{ label: "Overview" }]);
  const chartColors = useChartColors();
  const [sp, setSp] = useSearchParams();
  const filters = useMemo(() => parseFilters(sp), [sp]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [allDevices, setAllDevices] = useState<Device[]>([]);
  const [timeseries, setTimeseries] = useState<TimeseriesPoint[]>([]);
  const [options, setOptions] = useState<DeviceFilterOptions | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [live, setLive] = useState(true);
  const [liveStatus, setLiveStatus] = useState<LiveStatus>("disconnected");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [reportOpen, setReportOpen] = useState(false);
  const [reportAt, setReportAt] = useState("");
  const refreshing = useRef(false);

  const setFilters = (next: typeof filters) => setSp(filtersToSearchParams(next), { replace: true });
  const range = useMemo(() => resolveRange(filters), [filters]);

  const load = useCallback(async (showLoading = false) => {
    if (refreshing.current) return;
    refreshing.current = true;
    if (showLoading) setLoading(true);
    setErr(null);
    try {
      const fp = { q: filters.q || undefined, department: filters.department, pc_group: filters.pc_group, location: filters.location, status: filters.status, from: range.from, to: range.to };
      const baseFp = { from: range.from, to: range.to };
      const [s, d, base, ts, opt] = await Promise.all([getSummary(fp), queryDevices({ ...fp, limit: 200, offset: 0, sort: "energy", order: "desc" }), queryDevices({ ...baseFp, limit: 200, offset: 0, sort: "name", order: "asc" }), getTimeseries({ ...fp, bucket: filters.preset === "24h" ? "hour" : "day" }), options ? Promise.resolve(options) : getDeviceFilterOptions()]);
      setSummary(s); setDevices(d.items); setAllDevices(base.items); setTimeseries(ts); if (!options) setOptions(opt); setUpdatedAt(Date.now());
    } catch (e: unknown) { setErr(e instanceof Error ? e.message : "Failed to load"); }
    finally { refreshing.current = false; setLoading(false); }
  }, [filters, options, range]);

  useEffect(() => { void load(true); }, [load]);
  useEffect(() => { if (!live) { setLiveStatus("disconnected"); return; } return connectAdminEvents(() => void load(false), setLiveStatus); }, [load, live]);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 15000); return () => window.clearInterval(t); }, []);

  const faceted: DeviceFilterOptions = useMemo(() => ({ departments: optsFor("department", allDevices, filters).map(o=>o.value), pc_groups: optsFor("pc_group", allDevices, filters).map(o=>o.value), locations: optsFor("location", allDevices, filters).map(o=>o.value), statuses: statusOpts(allDevices, filters).map(o=>o.value) }), [allDevices, filters]);
  const facetCounts = useMemo(() => ({ department: optsFor("department", allDevices, filters), pc_group: optsFor("pc_group", allDevices, filters), location: optsFor("location", allDevices, filters), status: statusOpts(allDevices, filters) }), [allDevices, filters]);

  const exportCsv = () => {
    const rows = devices.map(d => ({ device_name: d.device_name, device_id: d.device_id, department: d.department, pc_group: d.pc_group, location: d.location, status: d.status, last_seen_at: d.last_seen_at || "", latest_measurement_at: d.latest_measurement_at || "", energy_wh: (d.total_cpu_package_energy_joules ?? 0) / 3600, co2e_g: d.total_estimated_operational_co2e_grams ?? 0, avg_power_watts: d.avg_power_watts ?? 0, measurement_count: d.measurement_count ?? 0 }));
    downloadText(`greencompute-overview-${new Date().toISOString().slice(0,19).replace(/[:T]/g,"-")}.csv`, toCsv(rows, [
      {key:"device_name",label:"Device Name"},{key:"device_id",label:"Device ID"},{key:"department",label:"Department"},{key:"pc_group",label:"PC Group"},{key:"location",label:"Location"},{key:"status",label:"Status"},{key:"last_seen_at",label:"Last Seen"},{key:"latest_measurement_at",label:"Latest Measurement"},{key:"energy_wh",label:"CPU Package Energy (Wh)"},{key:"co2e_g",label:"Estimated Operational CO2e (g)"},{key:"avg_power_watts",label:"Average Power (W)"},{key:"measurement_count",label:"Measurement Count"},
    ]));
  };

  const chartData = useMemo(() => timeseries.map(p => ({ day: p.bucket_start, wh: +(p.cpu_package_energy_joules_sum / 3600).toFixed(4), co2e: +p.estimated_operational_co2e_grams_sum.toFixed(3) })), [timeseries]);
  const topDevices = useMemo(() => [...devices].sort((a,b) => (b.total_cpu_package_energy_kwh || 0) - (a.total_cpu_package_energy_kwh || 0)).slice(0, 5), [devices]);
  const needsAttention = useMemo(() => devices.filter(d => d.status === "delayed" || d.status === "offline").sort((a,b)=> (a.status===b.status?0:a.status==="offline"?-1:1)), [devices]);
  const statusCounts = useMemo(() => ({ reporting: devices.filter(d=>d.status==='reporting').length, delayed: devices.filter(d=>d.status==='delayed').length, offline: devices.filter(d=>d.status==='offline').length }), [devices]);
  const updatedLabel = updatedAt ? (Math.max(0, Math.floor((now - updatedAt) / 1000)) < 5 ? "just now" : ago(new Date(updatedAt).toISOString())) : "-";
  const noMatch = !loading && summary && summary.devices_registered === 0;

  if (loading) return <div className="card">Loading...</div>;
  if (err) return <div className="card error">Error: {err} <button onClick={() => void load(true)}>Retry</button></div>;
  if (!summary) return null;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="title-row">
            <h2>Overview</h2>
            <span className="info-tip" tabIndex={0} aria-label="Metric note">ⓘ<span className="tip">CPU package energy measured via RAPL (Scaphandre). Not whole-system wall power. Status is current communication state.</span></span>
          </div>
          <p className="muted">Showing {summary.devices_registered} of {allDevices.length || summary.devices_registered} devices · {fmtRangeLabel(filters)}.</p>
        </div>
        <div className="row head-actions">
          <label className="live-toggle" title={liveStatus === "connected" ? "Live updates connected" : liveStatus === "reconnecting" ? "Reconnecting" : "Live updates disconnected"}>
            <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />
            <span className={live && liveStatus === "connected" ? "live-indicator active" : "live-indicator"} />Live
          </label>
          <span className="muted small">Updated {updatedLabel}</span>
          <button onClick={() => { setReportAt(new Date().toISOString()); setReportOpen(true); }}>Generate report</button>
          <button className="secondary" onClick={exportCsv}>Export CSV</button>
        </div>
      </div>

      <FilterBar value={filters} onChange={setFilters} options={faceted} counts={facetCounts} />

      {noMatch ? (
        <div className="card empty-state"><h3>No devices match these filters</h3><p className="muted">The selected filters don't overlap. Try removing one.</p><button className="primary" onClick={() => setFilters({ q:"", preset:"7d", from:"", to:"", department:[], pc_group:[], location:[], status:[] })}>Clear all filters</button></div>
      ) : (<>
      <div className="grid4">
        <div className="card stat"><div className="label">Devices</div><div className="value">{summary.devices_registered} <span className="unit">devices</span></div><div className="muted small">{summary.devices_registered} matched · {summary.devices_reporting} with data</div><div className="status-breakdown"><span className="sb reporting">{statusCounts.reporting} reporting</span><span className="sb delayed">{statusCounts.delayed} delayed</span><span className="sb offline">{statusCounts.offline} offline</span></div></div>
        <div className="card stat"><div className="label">CPU package energy</div><div className="value">{fmtKwh(summary.total_cpu_package_energy_kwh)}</div><div className="muted small">Total in selected range</div></div>
        <div className="card stat"><div className="label">Estimated operational CO₂e</div><div className="value">{fmtGrams(summary.total_estimated_operational_co2e_grams)}</div><div className="muted small">CPU package energy only</div></div>
        <div className="card stat"><div className="label">Measurements</div><div className="value">{summary.measurements.toLocaleString()}</div><div className="muted small">~1 per second per device while active</div></div>
      </div>

      <div className="overview-charts">
        <div className="card chart-card">
          <div className="row-between"><h3>Energy per {filters.preset === "24h" ? "hour" : "day"}</h3><span className="muted small">{fmtRangeLabel(filters)}</span></div>
          {chartData.length === 0 ? <div className="empty-state small-empty">No measurements in this range.</div> : (
            <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={chartColors.grid} strokeDasharray="3 4" />
                <XAxis dataKey="day" tickLine={false} tick={{ fontSize: 11, fill: chartColors.tick }} minTickGap={24} tickFormatter={(d) => new Date(d).toLocaleDateString([], { weekday: "short", day: "numeric" })} />
                <YAxis tick={{ fontSize: 11, fill: chartColors.tick }} width={64} tickFormatter={(v:number)=> { const n = Number(v); if (n === 0) return "0"; if (Math.abs(n) < 1) return n.toFixed(2); if (Math.abs(n) < 10) return n.toFixed(1); return n.toFixed(0); }} />
                <Tooltip cursor={{ fill: chartColors.cursor }} formatter={(v: number) => [fmtWh(Number(v)), "CPU package energy"]} labelFormatter={(d) => new Date(d).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })} contentStyle={{ background: chartColors.tooltipBg, border: `1px solid ${chartColors.tooltipBorder}`, borderRadius: 8, color: chartColors.text, fontSize: 12 }} />
                <Bar dataKey="wh" name="Energy" fill={chartColors.series1} radius={[6,6,0,0]} maxBarSize={56} />
              </BarChart>
            </ResponsiveContainer></div>
          )}
        </div>
        <div className="card">
          <div className="row-between"><h3>Top devices by energy</h3><Link to={`/devices?${filtersToSearchParams(filters).toString()}`} className="muted small">View all devices</Link></div>
          {topDevices.length === 0 ? <div className="muted small">No devices match.</div> : (
            <ul className="top-list">
              {topDevices.map(d => {
                const max = Math.max(0.000001, (topDevices[0]?.total_cpu_package_energy_kwh || 0) * 1000);
                const wh = (d.total_cpu_package_energy_kwh || 0) * 1000;
                const pct = Math.max(2, (wh / max) * 100);
                return (
                  <li key={d.device_id} className="top-item">
                    <div className="top-row"><Link to={`/devices/${encodeURIComponent(d.device_id)}`} className="top-name">{d.device_name || d.device_id}</Link><span className="mono small num">{fmtWh(wh)}</span></div>
                    <div className="top-bar"><span style={{ width: `${pct}%` }} /></div>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="needs-attn">
            <div className="row-between" style={{marginTop:16, marginBottom:8}}><h4 className="subhead">Needs attention</h4><span className="muted small">Delayed or offline</span></div>
            {needsAttention.length === 0 ? <span className="badge reporting"><span className="dot" />All devices reporting</span> : (
              <ul className="attention-list">
                {needsAttention.slice(0, 4).map(d => (
                  <li key={d.device_id}><span className={`badge ${d.status}`}><span className="dot" />{d.status}</span><Link to={`/devices/${encodeURIComponent(d.device_id)}`}>{d.device_name || d.device_id}</Link><span className="muted small" title={fmtDate(d.last_seen_at)}>{d.last_seen_at ? `Last seen ${ago(d.last_seen_at)}` : "Never seen"}</span></li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="row-between"><h3>Devices (top 5)</h3><Link to={`/devices?${filtersToSearchParams(filters).toString()}`} className="muted small">View all devices</Link></div>
        <table className="data compact">
          <thead><tr><th>Device</th><th>Status</th><th className="num">Energy</th><th /></tr></thead>
          <tbody>
            {topDevices.map(d => (
              <tr key={d.device_id} className="clickable" onClick={() => window.location.assign(`/devices/${encodeURIComponent(d.device_id)}`)}>
                <td><div className="name">{d.device_name || d.device_id}</div><div className="muted small">{d.department || "-"} · {d.pc_group || "-"}</div></td>
                <td><span className={`badge ${d.status}`}><span className="dot" />{d.status}</span></td>
                <td className="num">{fmtWh((d.total_cpu_package_energy_kwh || 0) * 1000)}</td>
                <td className="chev">›</td>
              </tr>
            ))}
            {topDevices.length === 0 && <tr><td colSpan={4} className="muted">No devices match the selected filters.</td></tr>}
          </tbody>
        </table>
      </div>

      <p className="muted small footnote">Values show CPU package energy (RAPL/Scaphandre), not whole-system wall power. Status reflects current communication, not historical activity.</p>
      </>)}

      {reportOpen && <ReportView title="Overview Report" generatedAt={reportAt} filters={filters} summary={summary} timeseries={timeseries} devices={devices} onClose={() => setReportOpen(false)} />}
    </div>
  );
}
