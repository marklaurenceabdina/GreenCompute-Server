import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getDevices } from "../api/endpoints";
import type { Device } from "../api/types";

function fmtDate(s: string | null) { return s ? new Date(s).toLocaleString() : "—"; }

export function DevicesPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { getDevices().then(setDevices).catch(e=>setErr(e.message)); }, []);
  return (
    <div className="page">
      <div className="page-head"><div><h2>Devices</h2><p className="muted">Registered GreenCompute clients and last reporting time.</p></div></div>
      {err && <div className="card error">{err}</div>}
      <div className="card">
        <table>
          <thead><tr><th>Device</th><th>ID</th><th>Group</th><th>Department</th><th>Location</th><th>Last seen</th><th>Latest measurement</th><th></th></tr></thead>
          <tbody>
            {devices.map(d => (
              <tr key={d.device_id}>
                <td>{d.device_name || "—"}</td>
                <td className="mono small">{d.device_id}</td>
                <td>{d.pc_group || "—"}</td>
                <td>{d.department || "—"}</td>
                <td>{d.location || "—"}</td>
                <td className="small">{fmtDate(d.last_seen_at)}</td>
                <td className="small">{fmtDate(d.latest_measurement_at)}</td>
                <td><Link to={`/devices/${encodeURIComponent(d.device_id)}`}>Details</Link></td>
              </tr>
            ))}
            {devices.length===0 && <tr><td colSpan={8} className="muted">No devices.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
