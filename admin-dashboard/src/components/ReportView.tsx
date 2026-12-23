import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Device, Summary, TimeseriesPoint } from '../api/types';
import { useChartColors } from '../hooks/useChartColors';
import { fmtRangeLabel, STATUS_LABELS, type SharedFilters } from '../lib/filters';
import { fmtWh } from '../lib/format';

function fmtDate(s: string | null | undefined) { return s ? new Date(s).toLocaleString() : '-'; }

type Props = {
  title: string;
  generatedAt: string;
  filters: SharedFilters;
  summary: Summary | null;
  timeseries: TimeseriesPoint[];
  devices: Device[];
  onClose: () => void;
};

export function ReportView({ title, generatedAt, filters, summary, timeseries, devices, onClose }: Props) {
  const chartColors = useChartColors();
  const scope = useMemo(() => {
    const parts = [`Date: ${fmtRangeLabel(filters)}`];
    if (filters.q.trim()) parts.push(`Search: ${filters.q.trim()}`);
    if (filters.department.length) parts.push(`Department: ${filters.department.join(', ')}`);
    if (filters.pc_group.length) parts.push(`PC Group: ${filters.pc_group.join(', ')}`);
    if (filters.location.length) parts.push(`Location: ${filters.location.join(', ')}`);
    if (filters.status.length) parts.push(`Status: ${filters.status.map(s=>STATUS_LABELS[s]||s).join(', ')}`);
    return parts;
  }, [filters]);

  const totals = useMemo(() => {
    const energyJ = devices.reduce((a,d)=>a + (d.total_cpu_package_energy_joules || 0), 0);
    const co2g = devices.reduce((a,d)=>a + (d.total_estimated_operational_co2e_grams || 0), 0);
    const meas = devices.reduce((a,d)=>a + (d.measurement_count || 0), 0);
    return { energyJ, co2g, meas };
  }, [devices]);

  const chartData = timeseries.map(p => ({ t: new Date(p.bucket_start).toLocaleString(), energy_wh: +(p.cpu_package_energy_joules_sum / 3600).toFixed(3), power_w: +p.cpu_package_power_watts_avg.toFixed(3), co2e_g: +p.estimated_operational_co2e_grams_sum.toFixed(4) }));

  return (
    <div className="report-overlay">
      <div className="report-toolbar no-print">
        <div>
          <strong>Report preview</strong>
          <div className="muted small">Use browser Print / Save as PDF. Filters and scope are included.</div>
        </div>
        <div className="row">
          <button onClick={() => window.print()}>Print / Save PDF</button>
          <button className="secondary" onClick={onClose}>Close</button>
        </div>
      </div>

      <div className="report-page" id="report-print-root">
        <header className="report-header">
          <div>
            <div className="eyebrow">GreenCompute</div>
            <h1>{title}</h1>
            <div className="muted small">Generated: {fmtDate(generatedAt)}</div>
          </div>
          <div className="report-scope">
            <div className="label">Report scope / active filters</div>
            <ul>{scope.map((s,i)=><li key={i}>{s}</li>)}</ul>
            <div className="muted small">Status meaning: Reporting = last contact &lt;5m; Delayed = 5-30m; Offline = &gt;30m/never. Historical values reflect measurements in the selected date range; status reflects current communication.</div>
          </div>
        </header>

        <section className="report-grid">
          <div className="report-stat"><div className="label">Measurements (filtered)</div><div className="value">{(summary?.measurements ?? totals.meas).toLocaleString()}</div></div>
          <div className="report-stat"><div className="label">Devices in scope</div><div className="value">{summary?.devices_registered ?? devices.length}</div><div className="muted small">Reporting now: {summary?.devices_active_reporting ?? 0}</div></div>
          <div className="report-stat"><div className="label">CPU package energy</div><div className="value">{fmtWh((summary?.total_cpu_package_energy_joules ?? totals.energyJ) / 3600)}</div><div className="muted small">CPU package (RAPL) total in selected range</div></div>
          <div className="report-stat"><div className="label">Estimated operational CO2e</div><div className="value">{(summary?.total_estimated_operational_co2e_grams ?? totals.co2g).toFixed(2)} g</div><div className="muted small">CPU package energy only</div></div>
        </section>

        <section className="card report-section">
          <h3>Energy / Power Trend (filtered)</h3>
          {chartData.length === 0 ? <div className="muted">No timeseries data for selected filters.</div> : (
            <div className="report-chart">
              <ResponsiveContainer width="100%" height={260}>
                <LineChart data={chartData} margin={{ left: 8, right: 16, top: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                  <XAxis dataKey="t" hide />
                  <YAxis yAxisId="left" tick={{ fontSize: 11, fill: chartColors.tick }} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: chartColors.tick }} />
                  <Tooltip cursor={{ stroke: chartColors.grid }} contentStyle={{ background: chartColors.tooltipBg, border: `1px solid ${chartColors.tooltipBorder}`, borderRadius: 8, color: chartColors.text, fontSize: 12 }} />
                  <Line yAxisId="left" type="monotone" dataKey="energy_wh" name="Energy (Wh)" dot={false} stroke={chartColors.series1} />
                  <Line yAxisId="right" type="monotone" dataKey="power_w" name="Avg power (W)" dot={false} stroke={chartColors.series2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="card report-section">
          <h3>CO2e Trend (filtered)</h3>
          {chartData.length === 0 ? <div className="muted">No timeseries data for selected filters.</div> : (
            <div className="report-chart">
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={chartData} margin={{ left: 8, right: 16, top: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                  <XAxis dataKey="t" hide />
                  <YAxis tick={{ fontSize: 11, fill: chartColors.tick }} />
                  <Tooltip cursor={{ fill: chartColors.cursor }} contentStyle={{ background: chartColors.tooltipBg, border: `1px solid ${chartColors.tooltipBorder}`, borderRadius: 8, color: chartColors.text, fontSize: 12 }} />
                  <Bar dataKey="co2e_g" name="CO2e (g)" fill={chartColors.series3} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="card report-section">
          <h3>Devices / Measurements in scope</h3>
          <table className="report-table">
            <thead><tr><th>Device</th><th>Group</th><th>Department</th><th>Location</th><th>Status</th><th>Latest measurement</th><th>Energy (Wh)</th><th>CO2e (g)</th><th>Avg W</th><th>Samples</th></tr></thead>
            <tbody>
              {devices.map(d => (
                <tr key={d.device_id}>
                  <td>{d.device_name || d.device_id}</td>
                  <td>{d.pc_group || '-'}</td>
                  <td>{d.department || '-'}</td>
                  <td>{d.location || '-'}</td>
                  <td>{STATUS_LABELS[d.status] || d.status}</td>
                  <td>{fmtDate(d.latest_measurement_at)}</td>
                  <td>{fmtWh((d.total_cpu_package_energy_joules || 0) / 3600)}</td>
                  <td>{(d.total_estimated_operational_co2e_grams || 0).toFixed(3)}</td>
                  <td>{(d.avg_power_watts || 0).toFixed(2)}</td>
                  <td>{d.measurement_count ?? 0}</td>
                </tr>
              ))}
              {devices.length === 0 && <tr><td colSpan={10} className="muted">No devices match the selected filters.</td></tr>}
            </tbody>
          </table>
        </section>

        <footer className="muted small report-footer">Metric note: {summary?.metric_note || 'CPU package energy measured via RAPL (Scaphandre). Not whole-system wall power.'}</footer>
      </div>
    </div>
  );
}
