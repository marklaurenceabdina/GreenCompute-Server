import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getDevices, getSummary } from "../api/endpoints";
import { connectAdminEvents, type LiveStatus } from "../api/events";
import type { Device, Summary } from "../api/types";

function fmtJ(j: number) {
  if (j >= 3_600_000) return (j/3_600_000).toFixed(4) + " kWh";
  if (j >= 1000) return (j/1000).toFixed(2) + " kJ";
  return j.toFixed(2) + " J";
}
function fmtDate(s: string | null) { return s ? new Date(s).toLocaleString() : "—"; }

export function OverviewPage() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [liveStatus, setLiveStatus] = useState<LiveStatus>("disconnected");
  const refreshing = useRef(false);

  const load = useCallback(async (showLoading = false) => {
    if (refreshing.current) return;

    refreshing.current = true;

    if (showLoading) setLoading(true);
    setErr(null);

    try {
      const [s, d] = await Promise.all([getSummary(), getDevices()]);
      setSummary(s);
      setDevices(d);
    } catch (e: any) {
      setErr(e?.message || "Failed to load");
    } finally {
      refreshing.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);

    const disconnect = connectAdminEvents(
      () => void load(false),
      setLiveStatus,
    );

    return disconnect;
  }, [load]);

  if (loading) return <div className="card">Loading...</div>;
  if (err) return <div className="card error">Error: {err} <button onClick={() => void load(true)}>Retry</button></div>;
  if (!summary) return null;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Overview</h2>
          <p className="muted">Centralized CPU package energy measurements from registered GreenCompute clients.</p>
        </div>
        <div className="row-between">
          <span className={"pill " + (liveStatus === "connected" ? "ok" : "idle")}>
            {liveStatus === "connected"
              ? "Live"
              : liveStatus === "reconnecting"
                ? "Reconnecting..."
                : "Disconnected"}
          </span>
          <button onClick={() => void load(true)}>Refresh</button>
        </div>
      </div>

      <div className="grid4">
        <div className="card stat"><div className="label">Devices reporting</div><div className="value">{summary.devices_reporting} / {summary.devices_registered}</div></div>
        <div className="card stat"><div className="label">Measurements</div><div className="value">{summary.measurements.toLocaleString()}</div></div>
        <div className="card stat"><div className="label">CPU package energy (total)</div><div className="value">{summary.total_cpu_package_energy_kwh.toFixed(4)} kWh</div><div className="muted small">{fmtJ(summary.total_cpu_package_energy_joules)}</div></div>
        <div className="card stat"><div className="label">Estimated operational CO₂e</div><div className="value">{summary.total_estimated_operational_co2e_grams.toFixed(2)} g</div><div className="muted small">From CPU package energy only</div></div>
      </div>

      <div className="card note"><strong>Metric note:</strong> {summary.metric_note}</div>

      <div className="card">
        <div className="row-between"><h3>Devices</h3><div className="muted small">Latest: {fmtDate(summary.latest_measurement_at)}</div></div>
        <table>
          <thead><tr><th>Name</th><th>Group</th><th>Department</th><th>Status</th><th>Last seen</th><th></th></tr></thead>
          <tbody>
            {devices.map(d => (
              <tr key={d.device_id}>
                <td>{d.device_name || d.device_id}</td>
                <td>{d.pc_group || "—"}</td>
                <td>{d.department || "—"}</td>
                <td><span className={"pill " + (d.latest_measurement_at ? "ok":"idle")}>{d.status}</span></td>
                <td className="muted small">{fmtDate(d.last_seen_at || d.latest_measurement_at)}</td>
                <td><Link to={`/devices/${encodeURIComponent(d.device_id)}`}>View</Link></td>
              </tr>
            ))}
            {devices.length === 0 && <tr><td colSpan={6} className="muted">No devices registered.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
