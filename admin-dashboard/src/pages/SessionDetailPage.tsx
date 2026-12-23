import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getSessionDetail } from "../api/endpoints";
import { useChartColors } from "../hooks/useChartColors";
import { connectAdminEvents, type LiveStatus } from "../api/events";
import type { SessionDetail } from "../api/types";
import { fmtWh } from "../lib/format";

function fmtDate(s: string | null) {
  return s ? new Date(s).toLocaleString() : "—";
}

function fmtDuration(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function SessionDetailPage() {
  const chartColors = useChartColors();
  const { deviceId = "", sessionId = "" } = useParams();
  const id = decodeURIComponent(deviceId);
  const sid = decodeURIComponent(sessionId);
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [liveStatus, setLiveStatus] = useState<LiveStatus>("disconnected");
  const [copyLabel, setCopyLabel] = useState("Copy session ID");
  const refreshing = useRef(false);
  const measurementsDesc = session?.measurements ?? [];
  const measurementsAsc = [...measurementsDesc].sort((a, b) => {
    const t = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
    return t !== 0 ? t : a.id - b.id;
  });

  const load = useCallback(async (showLoading = false) => {
    if (refreshing.current) return;
    refreshing.current = true;
    if (showLoading) setLoading(true);
    setErr(null);
    try {
      const data = await getSessionDetail(id, sid);
      setSession(data);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Failed to load session report");
    } finally {
      refreshing.current = false;
      setLoading(false);
    }
  }, [id, sid]);

  useEffect(() => {
    void load(true);
    const disconnect = connectAdminEvents(
      (event) => {
        if (event.device_id === id && event.session_ids?.includes(sid)) void load(false);
      },
      setLiveStatus,
    );
    return disconnect;
  }, [load]);

  const copySessionId = async () => {
    try {
      await navigator.clipboard.writeText(sid);
      setCopyLabel("Copied");
      window.setTimeout(() => setCopyLabel("Copy session ID"), 1500);
    } catch {
      setCopyLabel("Copy unavailable");
      window.setTimeout(() => setCopyLabel("Copy session ID"), 1800);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="muted small">
            <Link to="/devices">Devices</Link> /{" "}
            <Link to={`/devices/${encodeURIComponent(id)}`}>{session?.device_name || id}</Link> / session report
          </p>
          <h2>Session Energy Report</h2>
          <div className="row session-id-row"><p className="muted small mono">{sid}</p><button className="button-secondary copy-button" onClick={() => void copySessionId()}>{copyLabel}</button></div>
        </div>
        <div className="row">
          <span className={"pill " + (liveStatus === "connected" ? "ok" : "idle")}>
            {liveStatus === "connected" ? "Live" : liveStatus === "reconnecting" ? "Reconnecting..." : "Disconnected"}
          </span>
          <button onClick={() => void load(true)}>Refresh</button>
        </div>
      </div>

      {err && <div className="card error">Error: {err}</div>}
      {loading && <div className="card">Loading...</div>}

      {!loading && session && (
        <>
          <div className="grid2">
            <div className="card stat">
              <div className="label">Session window</div>
              <div className="value small">
                {fmtDate(session.started_at)} → {fmtDate(session.ended_at)}
              </div>
              <div className="muted small">Duration: {fmtDuration(session.duration_seconds)} ({session.sample_count} samples) {session.is_active && <span className="active-session-badge">Active</span>}</div>
            </div>
            <div className="card stat">
              <div className="label">CPU package energy</div>
              <div className="value">{fmtWh(session.total_energy_joules / 3600)}</div>
              <div className="muted small">{session.total_energy_joules.toFixed(2)} J (RAPL only)</div>
            </div>
            <div className="card stat">
              <div className="label">Power (avg / peak)</div>
              <div className="value">
                {session.avg_power_watts.toFixed(2)} W <span className="muted small">/ {session.peak_power_watts.toFixed(2)} W</span>
              </div>
            </div>
            <div className="card stat">
              <div className="label">Estimated operational CO₂e</div>
              <div className="value">{session.total_co2e_grams.toFixed(4)} g</div>
            </div>
          </div>

          <div className="card">
            <h3>CPU package power during session (W)</h3>
            <p className="muted small">RAPL CPU package metrics only. Not whole-system wall power.</p>
            <div style={{ width: "100%", height: 280 }}>
              {session.measurements.length === 0 ? (
                <div className="muted">No measurements in this session.</div>
              ) : (
                <ResponsiveContainer>
                  <LineChart data={session.measurements}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                    <XAxis dataKey="timestamp" tickFormatter={(v) => new Date(v).toLocaleTimeString()} minTickGap={30} tick={{ fontSize: 11, fill: chartColors.tick }} />
                    <YAxis tick={{ fontSize: 11, fill: chartColors.tick }} />
                    <Tooltip cursor={{ stroke: chartColors.grid }} labelFormatter={(v) => new Date(String(v)).toLocaleString()} contentStyle={{ background: chartColors.tooltipBg, border: `1px solid ${chartColors.tooltipBorder}`, borderRadius: 8, color: chartColors.text, fontSize: 12 }} />
                    <Legend wrapperStyle={{ color: chartColors.muted, fontSize: 12 }} />
                    <Line type="monotone" dataKey="power_watts" name="Power (W)" dot={false} stroke={chartColors.series1} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="card">
            <h3>Interval energy during session (Wh)</h3>
            <div style={{ width: "100%", height: 260 }}>
              {session.measurements.length === 0 ? (
                <div className="muted">No measurements in this session.</div>
              ) : (
                <ResponsiveContainer>
                  <LineChart data={session.measurements.map((m) => ({ ...m, energy_wh: m.energy_joules / 3600 }))}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                    <XAxis dataKey="timestamp" tickFormatter={(v) => new Date(v).toLocaleTimeString()} minTickGap={30} tick={{ fontSize: 11, fill: chartColors.tick }} />
                    <YAxis tick={{ fontSize: 11, fill: chartColors.tick }} />
                    <Tooltip cursor={{ stroke: chartColors.grid }} labelFormatter={(v) => new Date(String(v)).toLocaleString()} formatter={(value: number | string) => [fmtWh(Number(value)), "Energy"]} contentStyle={{ background: chartColors.tooltipBg, border: `1px solid ${chartColors.tooltipBorder}`, borderRadius: 8, color: chartColors.text, fontSize: 12 }} />
                    <Legend wrapperStyle={{ color: chartColors.muted, fontSize: 12 }} />
                    <Line type="monotone" dataKey="energy_wh" name="Energy (Wh)" dot={false} stroke={chartColors.series2} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="card">
            <h3>Session measurements ({session.measurements.length})</h3>
            <table>
              <thead>
                <tr>
                  <th>Client timestamp</th>
                  <th>Interval (s)</th>
                  <th>CPU package J</th>
                  <th>Watts</th>
                  <th>CO₂e (g)</th>
                </tr>
              </thead>
              <tbody>
                {session.measurements.map((r) => (
                  <tr key={r.id}>
                    <td className="small">{fmtDate(r.timestamp)}</td>
                    <td className="small">{r.interval_seconds.toFixed(2)}</td>
                    <td>{r.energy_joules.toFixed(3)}</td>
                    <td>{r.power_watts.toFixed(2)}</td>
                    <td>{(r.carbon_emissions * 1000).toFixed(6)}</td>
                  </tr>
                ))}
                {session.measurements.length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted">No measurements.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
