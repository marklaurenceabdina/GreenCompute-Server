import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { getDeviceFilterOptions, getSummary, getTimeseries, queryDevices } from "../api/endpoints";
import type { Device, DeviceFilterOptions, Summary, TimeseriesPoint } from "../api/types";
import { FilterBar } from "../components/FilterBar";
import { ReportView } from "../components/ReportView";
import { downloadText, filtersToSearchParams, fmtRangeLabel, parseFilters, resolveRange, toCsv } from "../lib/filters";
import { ago, fmtDate, fmtGrams, fmtWh } from "../lib/format";
import { useBreadcrumbs } from "../context/CrumbContext";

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

type SortKey = "name" | "pc_group" | "department" | "status" | "latest_activity" | "energy" | "co2e" | "avg_power";

export function DevicesPage() {
  useBreadcrumbs([{ label: "Devices" }]);
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const filters = useMemo(() => parseFilters(sp), [sp]);
  const sort = ((sp.get("sort") as SortKey) || "name");
  const order = (sp.get("order") as "asc" | "desc") || "asc";
  const offset = Number(sp.get("offset") || "0") || 0;
  const limit = Math.min(200, Math.max(10, Number(sp.get("limit") || "25") || 25));
  const [data, setData] = useState<{ items: Device[]; total: number }>({ items: [], total: 0 });
  const [allDevices, setAllDevices] = useState<Device[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [timeseries, setTimeseries] = useState<TimeseriesPoint[]>([]);
  const [options, setOptions] = useState<DeviceFilterOptions | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportAt, setReportAt] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  const setFilters = (next: typeof filters) => { const n = filtersToSearchParams(next); n.set("sort", sort); n.set("order", order); n.set("limit", String(limit)); n.set("offset", "0"); setSp(n, { replace: true }); };
  const setSort = (nextSort: SortKey) => { const nextOrder = sort === nextSort && order === "asc" ? "desc" : "asc"; const n = filtersToSearchParams(filters); n.set("sort", nextSort); n.set("order", nextOrder); n.set("limit", String(limit)); n.set("offset", String(offset)); setSp(n, { replace: true }); };
  const setOffset = (next: number) => { const n = filtersToSearchParams(filters); n.set("sort", sort); n.set("order", order); n.set("limit", String(limit)); n.set("offset", String(Math.max(0, next))); setSp(n, { replace: true }); };
  const setLimit = (next: number) => { const n = filtersToSearchParams(filters); n.set("sort", sort); n.set("order", order); n.set("limit", String(next)); n.set("offset", "0"); setSp(n, { replace: true }); };

  const load = useCallback(async () => {
    setLoading(true); setErr(null);
    try {
      const range = resolveRange(filters);
      const fp = { q: filters.q || undefined, department: filters.department, pc_group: filters.pc_group, location: filters.location, status: filters.status, from: range.from, to: range.to };
      const [res, base, sum, ts, opt] = await Promise.all([queryDevices({ ...fp, sort, order, limit, offset }), queryDevices({ from: range.from, to: range.to, limit: 200, offset: 0, sort: "name", order: "asc" }), getSummary(fp), getTimeseries({ ...fp, bucket: filters.preset === "24h" ? "hour" : "day" }), options ? Promise.resolve(options) : getDeviceFilterOptions()]);
      setData({ items: res.items, total: res.total }); setAllDevices(base.items); setSummary(sum); setTimeseries(ts); if (!options) setOptions(opt);
    } catch (e: unknown) { setErr(e instanceof Error ? e.message : "Failed to load"); }
    finally { setLoading(false); }
  }, [filters, sort, order, offset, limit, options]);

  useEffect(() => { void load(); }, [load]);

  const faceted: DeviceFilterOptions = useMemo(() => ({ departments: optsFor("department", allDevices, filters).map(o=>o.value), pc_groups: optsFor("pc_group", allDevices, filters).map(o=>o.value), locations: optsFor("location", allDevices, filters).map(o=>o.value), statuses: statusOpts(allDevices, filters).map(o=>o.value) }), [allDevices, filters]);
  const facetCounts = useMemo(() => ({ department: optsFor("department", allDevices, filters), pc_group: optsFor("pc_group", allDevices, filters), location: optsFor("location", allDevices, filters), status: statusOpts(allDevices, filters) }), [allDevices, filters]);

  const exportCsv = () => {
    const rows = data.items.map(d => ({ device_name: d.device_name, device_id: d.device_id, department: d.department, pc_group: d.pc_group, location: d.location, status: d.status, last_seen_at: d.last_seen_at || "", latest_measurement_at: d.latest_measurement_at || "", energy_wh: (d.total_cpu_package_energy_joules ?? 0) / 3600, co2e_g: d.total_estimated_operational_co2e_grams ?? 0, avg_power_watts: d.avg_power_watts ?? 0, measurement_count: d.measurement_count ?? 0 }));
    downloadText(`greencompute-devices-${new Date().toISOString().slice(0,19).replace(/[:T]/g,"-")}.csv`, toCsv(rows, [
      {key:"device_name",label:"Device Name"},{key:"device_id",label:"Device ID"},{key:"department",label:"Department"},{key:"pc_group",label:"PC Group"},{key:"location",label:"Location"},{key:"status",label:"Status"},{key:"last_seen_at",label:"Last Seen"},{key:"latest_measurement_at",label:"Latest Measurement"},{key:"energy_wh",label:"CPU Package Energy (Wh)"},{key:"co2e_g",label:"Estimated Operational CO2e (g)"},{key:"avg_power_watts",label:"Average Power (W)"},{key:"measurement_count",label:"Measurement Count"},
    ]));
  };

  const copyId = async (id: string) => { try { await navigator.clipboard.writeText(id); setCopied(id); window.setTimeout(() => setCopied(c => c === id ? null : c), 1200); } catch {} };
  const Th = ({ k, children, num }: { k: SortKey; children: React.ReactNode; num?: boolean }) => (
    <th className={num ? "num" : ""} aria-sort={sort === k ? (order === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className="th" onClick={() => setSort(k)}>{children}<span className="sort-mark">{sort === k ? (order === "asc" ? " ▲" : " ▼") : ""}</span></button>
    </th>
  );

  const start = data.total === 0 ? 0 : offset + 1;
  const end = Math.min(offset + data.items.length, data.total);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="title-row">
            <h2>Devices</h2>
            <span className="info-tip" tabIndex={0} aria-label="Metric note">ⓘ<span className="tip">Energy/CO₂e/avg power are for the selected range. Status is current communication state.</span></span>
          </div>
          <p className="muted">Registered GreenCompute clients. Scope: {fmtRangeLabel(filters)}.</p>
        </div>
        <div className="row">
          <button onClick={() => { setReportAt(new Date().toISOString()); setReportOpen(true); }}>Generate report</button>
          <button className="secondary" onClick={exportCsv}>Export CSV</button>
        </div>
      </div>
      <FilterBar value={filters} onChange={setFilters} options={faceted} counts={facetCounts} />
      {err && <div className="card error">{err}</div>}
      <div className="card">
        <div className="row-between table-meta">
          <div className="muted small">{loading ? "Loading..." : `${start}–${end} of ${data.total}`}</div>
          <label className="page-size muted small">Rows <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{[10,25,50,100].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead><tr>
              <Th k="name">Device</Th><Th k="pc_group">Group</Th><Th k="department">Department</Th><th>Location</th><Th k="status">Status</Th><Th k="latest_activity">Last seen</Th><Th k="energy" num>Energy</Th><Th k="co2e" num>CO₂e</Th><Th k="avg_power" num>Avg W</Th><th />
            </tr></thead>
            <tbody>
              {data.items.map(d => (
                <tr key={d.device_id} className="clickable" onClick={() => nav(`/devices/${encodeURIComponent(d.device_id)}`)} onKeyDown={(e) => { if (e.key === "Enter") nav(`/devices/${encodeURIComponent(d.device_id)}`); }} tabIndex={0}>
                  <td>
                    <div className="name">{d.device_name || "-"}</div>
                    <button type="button" className="idchip mono" title="Copy device ID" onClick={(e) => { e.stopPropagation(); void copyId(d.device_id); }}>
                      {copied === d.device_id ? "copied" : `${d.device_id.slice(0, 8)}…`}
                    </button>
                  </td>
                  <td className="ellipsis" title={d.pc_group}>{d.pc_group || "-"}</td>
                  <td className="ellipsis" title={d.department}>{d.department || "-"}</td>
                  <td className="ellipsis" title={d.location}>{d.location || "-"}</td>
                  <td><span className={`badge ${d.status}`}><span className="dot" />{d.status}</span></td>
                  <td title={fmtDate(d.last_seen_at || d.latest_measurement_at)}>{ago(d.last_seen_at || d.latest_measurement_at)}</td>
                  <td className="num">{fmtWh((d.total_cpu_package_energy_kwh || 0) * 1000)}</td>
                  <td className="num">{fmtGrams(d.total_estimated_operational_co2e_grams || 0)}</td>
                  <td className="num">{(d.avg_power_watts || 0).toFixed(1)}</td>
                  <td className="chev" aria-hidden="true">›</td>
                </tr>
              ))}
              {!loading && data.items.length === 0 && <tr><td colSpan={10} className="muted">No devices match the selected filters.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="row-between" style={{ marginTop: 12 }}>
          <button className="secondary" disabled={offset === 0} onClick={() => setOffset(offset - limit)}>Previous</button>
          <div className="muted small">Page {Math.floor(offset / limit) + 1} of {Math.max(1, Math.ceil(data.total / limit))}</div>
          <button className="secondary" disabled={offset + limit >= data.total} onClick={() => setOffset(offset + limit)}>Next</button>
        </div>
      </div>
      {reportOpen && <ReportView title="Devices Report" generatedAt={reportAt} filters={filters} summary={summary} timeseries={timeseries} devices={data.items} onClose={() => setReportOpen(false)} />}
    </div>
  );
}
