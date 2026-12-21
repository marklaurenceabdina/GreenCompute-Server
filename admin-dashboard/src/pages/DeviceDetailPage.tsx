import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from "recharts";
import { getDevices, getMeasurements, getSessions, getTimeseries } from "../api/endpoints";
import { connectAdminEvents, type LiveStatus } from "../api/events";
import type { Device, Measurement, SessionSummary, TimeseriesPoint } from "../api/types";

function fmtDate(s: string | null) { return s ? new Date(s).toLocaleString() : "—"; }

function fmtDuration(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function DeviceDetailPage() {
  const { deviceId = "" } = useParams();
  const id = decodeURIComponent(deviceId);
  const [device, setDevice] = useState<Device | null>(null);
  const [series, setSeries] = useState<TimeseriesPoint[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [rows, setRows] = useState<Measurement[]>([]);
  const [cursor, setCursor] = useState<{ before_timestamp?: string; before_id?: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [bucket, setBucket] = useState("hour");
  const [liveStatus, setLiveStatus] = useState<LiveStatus>("disconnected");
  const refreshing = useRef(false);

  const load = useCallback(async (showLoading = false) => {
    if (refreshing.current) return;
    refreshing.current = true;
    if (showLoading) setLoading(true);
    setErr(null);
    try {
      const [devs, ts, sess, page] = await Promise.all([
        getDevices(),
        getTimeseries({ device_id: id, bucket }),
        getSessions({ device_id: id, limit: 100 }),
        getMeasurements({ device_id: id, limit: 50 }),
      ]);
      setDevice(Array.isArray(devs) ? devs.find((d) => d.device_id === id) || null : null);
      setSeries(Array.isArray(ts) ? ts : []);
      setSessions(Array.isArray(sess) ? sess : []);
      setRows(Array.isArray(page?.items) ? page.items : []);
      setCursor(page.next_before_timestamp && page.next_before_id ? { before_timestamp: page.next_before_timestamp, before_id: page.next_before_id } : null);
    } catch (e: any) {
      setErr(e?.message || "Failed to load");
    } finally {
      refreshing.current = false;
      setLoading(false);
    }
  }, [id, bucket]);

  useEffect(() => {
    void load(true);
    const disconnect = connectAdminEvents(
      () => void load(false),
      setLiveStatus,
    );
    return disconnect;
  }, [load]);

  const loadMore = async () => {
    if (!cursor) return;
    try {
      const page = await getMeasurements({ device_id: id, limit: 50, ...cursor });
      setRows(r => [...r, ...page.items]);
      setCursor(page.next_before_timestamp && page.next_before_id ? { before_timestamp: page.next_before_timestamp, before_id: page.next_before_id } : null);
    } catch (e: any) { setErr(e?.message || "Failed to load more"); }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="muted small"><Link to="/devices">Devices</Link> / detail</p>
          <h2>{device?.device_name || id}</h2>
          <p className="muted small mono">{id}</p>
        </div>
        <div className="row">
          <select value={bucket} onChange={e => setBucket(e.target.value)}>
            <option value="minute">Minute</option>
            <option value="hour">Hour</option>
            <option value="day">Day</option>
          </select>
          <span className={"pill " + (liveStatus === "connected" ? "ok" : "idle")}>
            {liveStatus === "connected" ? "Live" : liveStatus === "reconnecting" ? "Reconnecting..." : "Disconnected"}
          </span>
          <button onClick={() => void load(true)}>Refresh</button>
        </div>
      </div>

      {err && <div className="card error">Error: {err}</div>}
      {loading && <div className="card">Loading...</div>}

      {!loading && (
        <>
          <div className="grid2">
            <div className="card stat"><div className="label">Status</div><div className="value">{device?.status || "unknown"}</div></div>
            <div className="card stat"><div className="label">Last seen / latest measurement</div><div className="value small">{fmtDate(device?.last_seen_at || device?.latest_measurement_at || null)}</div></div>
          </div>

          <div className="card">
            <h3>CPU package power (avg, W)</h3>
            <p className="muted small">RAPL CPU package metrics only. Not whole-system wall power.</p>
            <div style={{ width: "100%", height: 280 }}>
              {series.length === 0 ? <div className="muted">No data for selected range.</div> : (
                <ResponsiveContainer>
                  <LineChart data={series}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="bucket_start" tickFormatter={(v) => new Date(v).toLocaleString()} minTickGap={30} />
                    <YAxis />
                    <Tooltip labelFormatter={(v) => new Date(String(v)).toLocaleString()} />
                    <Legend />
                    <Line type="monotone" dataKey="cpu_package_power_watts_avg" name="Avg power (W)" dot={false} stroke="#2f7d4f" />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="card">
            <h3>CPU package energy (sum, kWh) & estimated operational CO₂e (sum, g)</h3>
            <p className="muted small">Energy is CPU package energy (RAPL). CO₂e is estimated from that energy only.</p>
            <div style={{ width: "100%", height: 280 }}>
              {series.length === 0 ? <div className="muted">No data for selected range.</div> : (
                <ResponsiveContainer>
                  <LineChart data={series}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="bucket_start" tickFormatter={(v) => new Date(v).toLocaleString()} minTickGap={30} />
                    <YAxis yAxisId="kwh" />
                    <YAxis yAxisId="co2" orientation="right" />
                    <Tooltip labelFormatter={(v) => new Date(String(v)).toLocaleString()} />
                    <Legend />
                    <Line yAxisId="kwh" type="monotone" dataKey="cpu_package_energy_kwh_sum" name="Energy (kWh)" dot={false} stroke="#1f6feb" />
                    <Line yAxisId="co2" type="monotone" dataKey="estimated_operational_co2e_grams_sum" name="CO₂e (g)" dot={false} stroke="#b7791f" />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="card">
            <h3>Sessions</h3>
            <p className="muted small">Click a session to view its energy report.</p>
            <table>
              <thead>
                <tr>
                  <th>Session</th>
                  <th>Started</th>
                  <th>Duration</th>
                  <th>Energy (J)</th>
                  <th>Energy (kWh)</th>
                  <th>Avg / Peak W</th>
                  <th>CO₂e (g)</th>
                  <th>Samples</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map(s => (
                  <tr key={s.session_id}>
                    <td className="mono small">
                      <Link to={`/devices/${encodeURIComponent(id)}/sessions/${encodeURIComponent(s.session_id)}`}>
                        {s.session_id.slice(0, 8)}…
                      </Link>
                    </td>
                    <td className="small">{fmtDate(s.started_at)}</td>
                    <td className="small">{fmtDuration(s.duration_seconds)}</td>
                    <td>{s.total_energy_joules.toFixed(2)}</td>
                    <td>{s.total_energy_kwh.toFixed(6)}</td>
                    <td className="small">{s.avg_power_watts.toFixed(2)} / {s.peak_power_watts.toFixed(2)}</td>
                    <td>{s.total_co2e_grams.toFixed(4)}</td>
                    <td>{s.sample_count}</td>
                  </tr>
                ))}
                {sessions.length === 0 && (
                  <tr><td colSpan={8} className="muted">No sessions recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="card">
            <h3>Recent measurements</h3>
            <table>
              <thead><tr><th>Client timestamp</th><th>Received</th><th>CPU package J</th><th>Watts</th><th>CO₂e (g)</th></tr></thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id}>
                    <td className="small">{fmtDate(r.timestamp)}</td>
                    <td className="small muted">{fmtDate(r.received_at)}</td>
                    <td>{r.energy_joules.toFixed(3)}</td>
                    <td>{r.power_watts.toFixed(2)}</td>
                    <td>{(r.carbon_emissions * 1000).toFixed(6)}</td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={5} className="muted">No measurements.</td></tr>}
              </tbody>
            </table>
            {cursor && <div style={{ marginTop: 12 }}><button onClick={loadMore}>Load more</button></div>}
          </div>
        </>
      )}
    </div>
  );
}
