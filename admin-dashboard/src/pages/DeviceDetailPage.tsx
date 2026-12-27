import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useChartColors } from "../hooks/useChartColors";
import { useBreadcrumbs } from "../context/CrumbContext";
import { getDeviceRangeSummary, getDevices, getMeasurements, getSessions, getTimeseries } from "../api/endpoints";
import { connectAdminEvents, type LiveStatus, type MeasurementsUpdatedEvent } from "../api/events";
import type { Device, DeviceRangeSummary, Measurement, MeasurementPage, SessionSummary, TimeseriesPoint } from "../api/types";
import { shortId } from "../lib/format";

type Range = "24h" | "7d" | "30d";
type Tab = "overview" | "sessions" | "raw";
type Cursor = { before_timestamp: string; before_id: number } | null;
type ChartPoint = TimeseriesPoint & { time_ms: number; energy_wh: number | null; gap?: boolean };

const RANGE_MS: Record<Range, number> = { "24h": 24 * 60 * 60_000, "7d": 7 * 24 * 60 * 60_000, "30d": 30 * 24 * 60 * 60_000 };
const RANGE_LABEL: Record<Range, string> = { "24h": "Last 24 hours", "7d": "Last 7 days", "30d": "Last 30 days" };
const PAGE_SIZE = 50;
const BUCKET_MS: Record<string, number> = { hour: 60 * 60_000, day: 24 * 60 * 60_000 };

function chartBucketStart(timestamp: string, bucket: string) {
  const date = new Date(timestamp);
  date.setUTCMinutes(0, 0, 0);
  if (bucket === "day") date.setUTCHours(0, 0, 0, 0);
  return date.toISOString();
}

function addMeasurementsToSeries(series: TimeseriesPoint[], rows: Measurement[], bucket: string) {
  const next = new Map(series.map((point) => [new Date(point.bucket_start).getTime(), point]));
  const additions = new Map<number, Measurement[]>();
  for (const row of rows) {
    const time = new Date(chartBucketStart(row.timestamp, bucket)).getTime();
    additions.set(time, [...(additions.get(time) ?? []), row]);
  }
  for (const [time, added] of additions) {
    const previous = next.get(time);
    const energy = added.reduce((total, row) => total + row.energy_joules, 0);
    const co2e = added.reduce((total, row) => total + row.carbon_emissions * 1000, 0);
    const sampleCount = added.length;
    const priorCount = previous?.sample_count ?? 0;
    const priorPowerTotal = (previous?.cpu_package_power_watts_avg ?? 0) * priorCount;
    const powerTotal = added.reduce((total, row) => total + row.power_watts, 0);
    const energyTotal = (previous?.cpu_package_energy_joules_sum ?? 0) + energy;
    next.set(time, {
      bucket_start: new Date(time).toISOString(),
      cpu_package_energy_joules_sum: energyTotal,
      cpu_package_energy_kwh_sum: energyTotal / 3_600_000,
      cpu_package_power_watts_avg: (priorPowerTotal + powerTotal) / (priorCount + sampleCount),
      estimated_operational_co2e_grams_sum: (previous?.estimated_operational_co2e_grams_sum ?? 0) + co2e,
      sample_count: priorCount + sampleCount,
    });
  }
  return [...next.values()].sort((a, b) => new Date(a.bucket_start).getTime() - new Date(b.bucket_start).getTime());
}

function dateRange(range: Range) {
  const to = new Date();
  return { from: new Date(to.getTime() - RANGE_MS[range]).toISOString(), to: to.toISOString() };
}

function fmtDate(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
}

function fmtDuration(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${remaining}s`;
  return `${remaining}s`;
}

function fmtCO2e(grams: number) {
  if (grams < 0.01) return `${(grams * 1000).toFixed(1)} mg`;
  if (grams >= 1000) return `${(grams / 1000).toFixed(2)} kg`;
  return `${grams.toFixed(2)} g`;
}

function relativeTime(value: string | null | undefined, now: number) {
  if (!value) return "No recent contact";
  const seconds = Math.max(0, Math.floor((now - new Date(value).getTime()) / 1000));
  if (seconds < 5) return "Just now";
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

function deviceStatus(device: Device | null, now: number) {
  if (!device?.active || !device.last_seen_at) return "offline";
  const age = Math.max(0, now - new Date(device.last_seen_at).getTime());
  if (age <= 5 * 60_000) return "reporting";
  if (age <= 30 * 60_000) return "delayed";
  return "offline";
}

function EnergyTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ payload?: ChartPoint }>; label?: string | number }) {
  const point = payload?.[0]?.payload;
  if (!active || !point || point.gap || point.energy_wh == null) return null;
  const time = typeof label === "number" ? label : point.time_ms;
  return (
    <div className="chart-tooltip">
      <strong>{fmtDate(new Date(time).toISOString())}</strong>
      <span>{point.energy_wh.toFixed(3)} Wh CPU package energy</span>
      <span>{fmtCO2e(point.estimated_operational_co2e_grams_sum)} estimated CO2e</span>
      <span>{point.sample_count.toLocaleString()} measurements</span>
    </div>
  );
}

function csvCell(value: string | number) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function downloadCsv(rows: Measurement[], deviceName: string) {
  const header = ["Timestamp (ISO)", "CPU package power (W)", "Estimated CO2e (g)", "CPU package energy (J)", "Interval (s)", "Emission factor (kg CO2e/kWh)"];
  const values = rows.map((row) => [row.timestamp, row.power_watts, row.carbon_emissions * 1000, row.energy_joules, row.interval_seconds, row.emission_factor]);
  const csv = [header, ...values].map((line) => line.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${deviceName.trim().replace(/[^\w-]+/g, "-") || "device"}-measurements.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

async function exportFullRange(
  params: { device_id: string; limit: number; session_id?: string; from?: string; to?: string },
  deviceName: string,
  onProgress: (label: string | null) => void,
) {
  const all: Measurement[] = [];
  let cursor: { before_timestamp: string; before_id: number } | null = null;
  let pageNo = 0;
  try {
    do {
      pageNo += 1;
      const page: MeasurementPage = await getMeasurements({ ...params, ...(cursor ?? {}) });
      all.push(...page.items);
      onProgress(`Fetching page ${pageNo}… (${all.length.toLocaleString()} rows)`);
      cursor = page.next_before_timestamp && page.next_before_id ? { before_timestamp: page.next_before_timestamp, before_id: page.next_before_id } : null;
    } while (cursor);
    all.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime() || a.id - b.id);
    let cumulativeJ = 0;
    const lines = ["Timestamp (ISO)", "Session ID", "Interval (s)", "CPU package energy (J)", "CPU package power (W)", "Estimated CO2e (mg)", "Cumulative (Wh)"];
    for (const row of all) {
      cumulativeJ += row.energy_joules;
      lines.push([row.timestamp, row.session_id || "legacy", row.interval_seconds, row.energy_joules, row.power_watts, row.carbon_emissions * 1_000_000, cumulativeJ / 3600].map(csvCell).join(","));
    }
    const blob = new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${deviceName.trim().replace(/[^\w-]+/g, "-") || "device"}-full-measurements.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  } finally {
    onProgress(null);
  }
}

const VALID_TABS = new Set<Tab>(["overview", "sessions", "raw"]);

function readTab(value: string | null): Tab {
  return value && VALID_TABS.has(value as Tab) ? (value as Tab) : "overview";
}

export function DeviceDetailPage() {
  const { deviceId = "" } = useParams();
  const id = decodeURIComponent(deviceId);
  const chartColors = useChartColors();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [device, setDevice] = useState<Device | null>(null);
  const [latestMeasurement, setLatestMeasurement] = useState<Measurement | null>(null);
  const [summary, setSummary] = useState<DeviceRangeSummary | null>(null);
  const [series, setSeries] = useState<TimeseriesPoint[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [rows, setRows] = useState<Measurement[]>([]);
  const [cursor, setCursor] = useState<Cursor>(null);
  const [range, setRange] = useState<Range>("7d");
  const tab = readTab(searchParams.get("tab"));
  const setTab = useCallback((next: Tab) => {
    setSearchParams((prev) => {
      const sp = new URLSearchParams(prev);
      if (next === "overview") sp.delete("tab"); else sp.set("tab", next);
      return sp;
    }, { replace: true });
  }, [setSearchParams]);
  const [live, setLive] = useState(true);
  const [liveStatus, setLiveStatus] = useState<LiveStatus>("disconnected");
  const [now, setNow] = useState(Date.now());
  const [hideShort, setHideShort] = useState(false);
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingRaw, setLoadingRaw] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rawError, setRawError] = useState<string | null>(null);
  const [rawSession, setRawSession] = useState("");
  const [rawFrom, setRawFrom] = useState("");
  const [rawTo, setRawTo] = useState("");
  const [rawExportProgress, setRawExportProgress] = useState<string | null>(null);
  const [copyMessage, setCopyMessage] = useState("");
  const [revision, setRevision] = useState(0);
  const [rawRevision, setRawRevision] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [bucketMode, setBucketMode] = useState<"auto" | "hour" | "day">("auto");
  const [chartScale, setChartScale] = useState<"average" | "peak">("average");
  const requestId = useRef(0);
  const rawRequestId = useRef(0);
  const deviceGeneration = useRef(0);
  const activeDeviceId = useRef(id);
  const rawLoadedKey = useRef("");
  const rawLoadedRevision = useRef(-1);
  const afterId = useRef<number | null>(null);
  const pendingWatermark = useRef(0);
  const drainingMeasurements = useRef(false);
  const activeRange = useRef(range);
  const activeBucket = useRef(range === "30d" ? "day" : "hour");
  const activeTab = useRef(tab);
  const knownSessionIds = useRef(new Set<string>());
  const sessionsReady = useRef(false);
  const bucket = bucketMode === "auto" ? (range === "30d" ? "day" : "hour") : bucketMode;
  const periodLabel = RANGE_LABEL[range];

  activeDeviceId.current = id;
  activeRange.current = range;
  activeBucket.current = bucket;
  activeTab.current = tab;

  const deviceLabel = device?.device_name || "";
  useBreadcrumbs(
    tab === "sessions"
      ? [{ label: "Devices", to: "/devices" }, { label: deviceLabel, to: `/devices/${encodeURIComponent(id)}` }, { label: "Sessions" }]
      : [{ label: "Devices", to: "/devices" }, { label: deviceLabel }],
  );
  const status = deviceStatus(device, now);
  const isReporting = status === "reporting";
  const liveEnabled = live && isReporting;
  const updatedLabel = updatedAt ? (Math.max(0, Math.floor((now - updatedAt) / 1000)) < 5 ? "just now" : relativeTime(new Date(updatedAt).toISOString(), now)) : "-";

  const drainMeasurements = useCallback(async (watermark = 0) => {
    if (id !== activeDeviceId.current) return;
    const generation = deviceGeneration.current;
    pendingWatermark.current = Math.max(pendingWatermark.current, watermark);
    if (afterId.current === null || drainingMeasurements.current) return;
    drainingMeasurements.current = true;
    let morePages = false;
    let stalled = false;
    let sessionsChanged = false;
    try {
      do {
        const page = await getMeasurements({ device_id: id, limit: 500, after_id: afterId.current });
        if (generation !== deviceGeneration.current || id !== activeDeviceId.current) return;
        const added = page.items.filter((row) => row.id > (afterId.current ?? 0));
        if (added.length === 0) {
          stalled = true;
          break;
        }
        afterId.current = Math.max(afterId.current ?? 0, ...added.map((row) => row.id));
        morePages = added.length === 500;

        const period = dateRange(activeRange.current);
        const fromMs = new Date(period.from).getTime();
        const toMs = new Date(period.to).getTime();
        const inRange = added.filter((row) => {
          const time = new Date(row.timestamp).getTime();
          return time >= fromMs && time <= toMs;
        });

        if (added.length) {
          const latest = added.reduce((current, row) => new Date(row.timestamp) > new Date(current.timestamp) ? row : current);
          setLatestMeasurement((current) => !current || new Date(latest.timestamp) >= new Date(current.timestamp) ? latest : current);
        }
        if (inRange.length) {
          const energy = inRange.reduce((total, row) => total + row.energy_joules, 0);
          const co2e = inRange.reduce((total, row) => total + row.carbon_emissions * 1000, 0);
          const interval = inRange.reduce((total, row) => total + row.interval_seconds, 0);
          const peak = Math.max(...inRange.map((row) => row.power_watts));
          setSummary((current) => current ? {
            ...current,
            measurement_count: current.measurement_count + inRange.length,
            total_energy_joules: current.total_energy_joules + energy,
            total_co2e_grams: current.total_co2e_grams + co2e,
            interval_seconds: current.interval_seconds + interval,
            average_power_watts: current.interval_seconds + interval > 0
              ? (current.average_power_watts * current.interval_seconds + energy) / (current.interval_seconds + interval)
              : 0,
            peak_power_watts: Math.max(current.peak_power_watts, peak),
          } : current);
          setSeries((current) => addMeasurementsToSeries(current, inRange, activeBucket.current));
          if (activeTab.current === "raw") {
            setRows((current) => {
              const existing = new Set(current.map((row) => row.id));
              return [...inRange.filter((row) => !existing.has(row.id)), ...current]
                .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
            });
          }

          const newSessions = [...new Set(inRange.map((row) => row.session_id || "legacy"))]
            .filter((sessionId) => !knownSessionIds.current.has(sessionId));
          const sessionDeltas = new Map<string, Measurement[]>();
          for (const row of inRange) {
            const sessionId = row.session_id || "legacy";
            sessionDeltas.set(sessionId, [...(sessionDeltas.get(sessionId) ?? []), row]);
          }
          setSessions((current) => current.map((session) => {
            const changedRows = sessionDeltas.get(session.session_id);
            if (!changedRows) return session;
            const addedEnergy = changedRows.reduce((total, row) => total + row.energy_joules, 0);
            const addedDuration = changedRows.reduce((total, row) => total + row.interval_seconds, 0);
            const totalEnergy = session.total_energy_joules + addedEnergy;
            const totalDuration = session.duration_seconds + addedDuration;
            return {
              ...session,
              started_at: changedRows.reduce((value, row) => row.timestamp < value ? row.timestamp : value, session.started_at),
              ended_at: changedRows.reduce((value, row) => row.timestamp > value ? row.timestamp : value, session.ended_at),
              duration_seconds: totalDuration,
              sample_count: session.sample_count + changedRows.length,
              total_energy_joules: totalEnergy,
              total_energy_kwh: totalEnergy / 3_600_000,
              avg_power_watts: totalDuration > 0 ? totalEnergy / totalDuration : session.avg_power_watts,
              peak_power_watts: Math.max(session.peak_power_watts, ...changedRows.map((row) => row.power_watts)),
              total_co2e_grams: session.total_co2e_grams + changedRows.reduce((total, row) => total + row.carbon_emissions * 1000, 0),
              is_active: true,
            };
          }));
          if (sessionsReady.current && newSessions.length) {
            newSessions.forEach((sessionId) => knownSessionIds.current.add(sessionId));
            sessionsChanged = true;
            setSummary((current) => current ? { ...current, session_count: current.session_count + newSessions.length } : current);
          }
        }
      } while (morePages || afterId.current < pendingWatermark.current);

      if (sessionsChanged) {
        const period = dateRange(activeRange.current);
        const updated = await getSessions({ device_id: id, limit: 500, ...period });
        if (generation !== deviceGeneration.current || id !== activeDeviceId.current) return;
        setSessions(updated);
        knownSessionIds.current = new Set(updated.map((session) => session.session_id));
      }
    } catch {
      // Keep the current cursor; the periodic delta drain retries without reloading report history.
    } finally {
      if (generation === deviceGeneration.current && id === activeDeviceId.current) {
        drainingMeasurements.current = false;
        if (!stalled && afterId.current !== null && afterId.current < pendingWatermark.current) {
          void drainMeasurements(pendingWatermark.current);
        }
      }
    }
  }, [id]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    deviceGeneration.current += 1;
    afterId.current = null;
    pendingWatermark.current = 0;
    drainingMeasurements.current = false;
    sessionsReady.current = false;
    knownSessionIds.current.clear();
    void getMeasurements({ device_id: id, limit: 1 }).then((page) => {
      if (cancelled) return;
      const latest = page.items[0] ?? null;
      afterId.current = latest?.id ?? 0;
      setLatestMeasurement(latest);
      if (pendingWatermark.current > (afterId.current ?? 0)) void drainMeasurements(pendingWatermark.current);
    }).catch(() => {
      // The SSE watermark and periodic delta fallback retry from the next successful baseline.
    });
    return () => { cancelled = true; };
  }, [id, drainMeasurements]);

  useEffect(() => {
    if (!isReporting && live) setLive(false);
  }, [isReporting, live]);

  useEffect(() => {
    if (!liveEnabled) {
      setLiveStatus("disconnected");
      return;
    }
    const handleUpdate = (event: MeasurementsUpdatedEvent) => {
      if (event.device_id !== id) return;
      if (event.last_seen_at) {
        setDevice((current) => current?.device_id === id ? { ...current, last_seen_at: event.last_seen_at ?? current.last_seen_at } : current);
      }
      void drainMeasurements(event.latest_record_id ?? 0);
    };
    const disconnect = connectAdminEvents(handleUpdate, (nextStatus) => {
      setLiveStatus(nextStatus);
      if (nextStatus === "connected") void drainMeasurements(pendingWatermark.current);
    });
    return disconnect;
  }, [liveEnabled, id, drainMeasurements]);

  useEffect(() => { setShowAllSessions(false); }, [id, range]);

  useEffect(() => {
    const currentRequest = ++requestId.current;
    const period = dateRange(range);
    sessionsReady.current = false;
    knownSessionIds.current.clear();
    setLoading(true);
    setError(null);
    setSummary(null);
    setSeries([]);
    setSessions([]);
    void Promise.all([
      getDevices(),
      getDeviceRangeSummary(id, period),
      getTimeseries({ device_id: id, bucket, ...period }),
      getSessions({ device_id: id, limit: 500, ...period }),
    ]).then(([devices, nextSummary, nextSeries, nextSessions]) => {
      if (currentRequest !== requestId.current) return;
      setDevice(devices.find((item) => item.device_id === id) ?? null);
      setSummary(nextSummary);
      setSeries([...nextSeries].sort((a, b) => new Date(a.bucket_start).getTime() - new Date(b.bucket_start).getTime()));
      setSessions(nextSessions);
      knownSessionIds.current = new Set(nextSessions.map((session) => session.session_id));
      sessionsReady.current = true;
      setUpdatedAt(Date.now());
    }).catch((e: unknown) => {
      if (currentRequest === requestId.current) setError(e instanceof Error ? e.message : "Failed to load device report");
    }).finally(() => {
      if (currentRequest === requestId.current) setLoading(false);
    });
    return () => { requestId.current += 1; };
  }, [id, range, bucket, revision]);

  useEffect(() => {
    if (!liveEnabled) return;
    const reconcile = async () => {
      const generation = deviceGeneration.current;
      const period = dateRange(activeRange.current);
      try {
        const [devices, nextSummary, nextSeries] = await Promise.all([
          getDevices(),
          getDeviceRangeSummary(id, period),
          getTimeseries({ device_id: id, bucket: activeBucket.current, ...period }),
        ]);
        if (generation !== deviceGeneration.current || id !== activeDeviceId.current) return;
        setDevice(devices.find((item) => item.device_id === id) ?? null);
        setSummary(nextSummary);
        setSeries([...nextSeries].sort((a, b) => new Date(a.bucket_start).getTime() - new Date(b.bucket_start).getTime()));
        setUpdatedAt(Date.now());
      } catch {
        // Keep showing the last good report; SSE catch-up continues independently.
      }
      if (generation === deviceGeneration.current && id === activeDeviceId.current) {
        void drainMeasurements(pendingWatermark.current);
      }
    };
    const timer = window.setInterval(() => void reconcile(), 60_000);
    return () => window.clearInterval(timer);
  }, [id, live, drainMeasurements]);

  const rawParams = useMemo(() => {
    const period = dateRange(range);
    return {
      device_id: id,
      limit: PAGE_SIZE,
      from: rawFrom ? new Date(rawFrom).toISOString() : period.from,
      to: rawTo ? new Date(rawTo).toISOString() : period.to,
      ...(rawSession ? { session_id: rawSession } : {}),
    };
  }, [id, range, rawFrom, rawTo, rawSession]);

  useEffect(() => {
    if (tab !== "raw") return;
    const key = `${id}:${range}:${rawSession}:${rawFrom}:${rawTo}`;
    if (rawLoadedKey.current === key && rawLoadedRevision.current === rawRevision) return;
    const currentRequest = ++rawRequestId.current;
    setLoadingRaw(true);
    setRawError(null);
    setRows([]);
    setCursor(null);
    void getMeasurements(rawParams).then((page) => {
      if (currentRequest !== rawRequestId.current) return;
      setRows((current) => {
        const merged = new Map(current.map((row) => [row.id, row]));
        page.items.forEach((row) => merged.set(row.id, row));
        return [...merged.values()].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      });
      rawLoadedKey.current = key;
      rawLoadedRevision.current = rawRevision;
      setCursor(page.next_before_timestamp && page.next_before_id ? { before_timestamp: page.next_before_timestamp, before_id: page.next_before_id } : null);
    }).catch((e: unknown) => {
      if (currentRequest === rawRequestId.current) setRawError(e instanceof Error ? e.message : "Failed to load measurements");
    }).finally(() => {
      if (currentRequest === rawRequestId.current) setLoadingRaw(false);
    });
    return () => { rawRequestId.current += 1; };
  }, [id, range, tab, rawRevision, rawSession, rawFrom, rawTo, rawParams]);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore) return;
    const currentRequest = rawRequestId.current;
    setLoadingMore(true);
    setRawError(null);
    try {
      const page = await getMeasurements({ ...rawParams, ...cursor });
      if (currentRequest !== rawRequestId.current) return;
      setRows((previous) => [...previous, ...page.items]);
      setCursor(page.next_before_timestamp && page.next_before_id ? { before_timestamp: page.next_before_timestamp, before_id: page.next_before_id } : null);
    } catch (e: unknown) {
      if (currentRequest === rawRequestId.current) setRawError(e instanceof Error ? e.message : "Failed to load more measurements");
    } finally {
      if (currentRequest === rawRequestId.current) setLoadingMore(false);
    }
  }, [cursor, loadingMore, rawParams]);

  const copyDeviceId = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setCopyMessage("Copied");
      window.setTimeout(() => setCopyMessage(""), 1500);
    } catch {
      setCopyMessage("Copy unavailable");
      window.setTimeout(() => setCopyMessage(""), 1800);
    }
  };

  const chartData = useMemo<ChartPoint[]>(() => {
    const base = series.map((point) => ({
      ...point,
      time_ms: new Date(point.bucket_start).getTime(),
      energy_wh: point.cpu_package_energy_joules_sum / 3600,
    })).filter((point) => Number.isFinite(point.time_ms)).sort((a, b) => a.time_ms - b.time_ms);
    if (base.length < 2) return base;
    const gapMs = (BUCKET_MS[bucket] ?? 60 * 60_000) * 2;
    const out: ChartPoint[] = [];
    for (let i = 0; i < base.length; i += 1) {
      out.push(base[i]);
      const next = base[i + 1];
      if (next && next.time_ms - base[i].time_ms > gapMs) {
        out.push({ ...base[i], time_ms: base[i].time_ms + (BUCKET_MS[bucket] ?? 60 * 60_000), energy_wh: null, gap: true });
      }
    }
    return out;
  }, [series, bucket]);

  const shownSessions = sessions.filter((session) => {
    return !hideShort || session.duration_seconds == null || session.duration_seconds >= 30 || session.is_active;
  });
  const visibleSessions = showAllSessions ? shownSessions : shownSessions.slice(0, 10);
  const totalWh = (summary?.total_energy_joules ?? 0) / 3600;
  const avgWhPerDay = range === "24h" ? totalWh : totalWh / (range === "7d" ? 7 : 30);
  const avgSessionMin = summary && summary.session_count > 0 ? (summary.interval_seconds / summary.session_count / 60) : 0;
  const peakPoint = series.reduce<TimeseriesPoint | null>((best, point) => !best || point.cpu_package_power_watts_avg > best.cpu_package_power_watts_avg ? point : best, null);
  const latestAge = latestMeasurement ? relativeTime(latestMeasurement.timestamp, now) : "no readings";
  const latestLabel = latestMeasurement ? `${latestMeasurement.power_watts.toFixed(2)} W · ${latestAge}` : "No readings";
  const validWh = chartData.filter((p): p is ChartPoint & { energy_wh: number } => !p.gap && p.energy_wh != null && Number.isFinite(p.energy_wh)).map(p => p.energy_wh).sort((a,b)=>a-b);
  const chartCap = chartScale === "average" && validWh.length > 2 ? Math.max(...validWh.slice(0, Math.ceil(validWh.length * 0.9)), validWh[0] + 0.1) : "auto";
  const axisTimes = chartData.filter(p => !p.gap).map(p => p.time_ms);
  const axisTicks = axisTimes.length <= 6 ? axisTimes : Array.from({ length: 6 }, (_, index) => axisTimes[Math.round(index * (axisTimes.length - 1) / 5)]);
  const latestFresh = !!latestMeasurement && (now - new Date(latestMeasurement.timestamp).getTime()) <= 5 * 60_000;
  const noDataInRange = !loading && !error && (summary?.measurement_count ?? 0) === 0;

  return (
    <div className="page device-detail">
      <div className="page-head device-page-head">
        <div className="device-head-main">
          <div className="device-title-row"><h2>{device?.device_name || id}</h2><span className={`status-badge ${status}`}>{status === "reporting" ? "Reporting" : status === "delayed" ? "Delayed" : "Offline"}</span><span className="muted small status-seen">Last seen {relativeTime(device?.last_seen_at, now)}</span></div>
          <div className="device-subline">
            <span className="id-chip" title={id}><span className="mono">{id}</span><button className="copy-button" onClick={() => void copyDeviceId()} aria-label="Copy device ID">{copyMessage || "Copy"}</button></span>
            {device?.pc_group && <span className="meta-chip">{device.pc_group}</span>}
            {device?.department && <span className="meta-chip">{device.department}</span>}
            {device?.location && <span className="meta-chip">{device.location}</span>}
          </div>
        </div>
        <div className="device-tools">
          <div className="range-control" aria-label="Reporting range">
            {(["24h", "7d", "30d"] as Range[]).map((option) => <button key={option} type="button" className={range === option ? "selected" : ""} onClick={() => setRange(option)}>{option === "24h" ? "24 hours" : option === "7d" ? "7 days" : "30 days"}</button>)}
          </div>
          <label className={`live-toggle ${!isReporting ? "disabled" : ""}`} title={!isReporting ? "Device is not reporting" : (liveStatus === "connected" ? "Live updates connected" : "Live updates disconnected")}>
            <button type="button" role="switch" aria-checked={liveEnabled} aria-label="Live updates" className={`switch ${liveEnabled ? "on" : ""}`} disabled={!isReporting} onClick={() => setLive((v) => !v)}><span className="switch-thumb" /></button>
            <span className={liveEnabled && liveStatus === "connected" ? "live-indicator active" : "live-indicator"} />Live
          </label>
          <span className="muted small updated-at">Updated {updatedLabel}</span>
          <button className="button-secondary" onClick={() => { setRevision((value) => value + 1); if (tab === "raw") setRawRevision((value) => value + 1); }}>Refresh</button>
        </div>
      </div>

      <div className="detail-tabs-row">
        <div className="detail-tabs" role="tablist" aria-label="Device report sections">
          {([["overview", "Overview"], ["sessions", "Sessions"], ["raw", "Raw Data"]] as Array<[Tab, string]>).map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>{label}</button>)}
        </div>
        <span className="range-caption">{periodLabel} · {fmtDate(dateRange(range).from)} - {fmtDate(dateRange(range).to)}</span>
      </div>

      {error && <div className="card error" role="alert">Error: {error}</div>}
      {loading && <div className="card loading-state">Loading {periodLabel.toLowerCase()} report…</div>}

      {!loading && !error && tab === "overview" && (
        <>
          {noDataInRange && <div className="card empty-state"><h3>No measurements in this range</h3><p className="muted">Last seen {relativeTime(device?.last_seen_at, now)}. Try a wider range.</p><div className="row" style={{marginTop:10}}>{range === "24h" && <button className="button-secondary" onClick={() => setRange("7d")}>Try 7 days</button>}{range !== "30d" && <button className="button-secondary" onClick={() => setRange("30d")}>Try 30 days</button>}</div></div>}
          <div className="grid4 summary-cards">
            <div className="card stat compact-stat"><div className="label">Total CPU package energy</div><div className="value">{totalWh.toLocaleString(undefined, { maximumFractionDigits: 2 })} <span>Wh</span></div><div className="stat-sub">≈ {avgWhPerDay.toFixed(2)} Wh per day</div></div>
            <div className="card stat compact-stat"><div className="label">Estimated CO2e</div><div className="value">{fmtCO2e(summary?.total_co2e_grams ?? 0)}</div><div className="stat-sub">Per-measurement emission factor (operational)</div></div>
            <div className="card stat compact-stat"><div className="label">Average / peak power</div><div className="value">{(summary?.average_power_watts ?? 0).toFixed(1)} <span>W avg</span></div><div className="stat-sub">Peak {(summary?.peak_power_watts ?? 0).toFixed(1)} W · CPU package (RAPL)</div></div>
            <div className="card stat compact-stat"><div className="label">Sessions in range</div><div className="value">{(summary?.session_count ?? 0).toLocaleString()}</div><div className="stat-sub">{summary?.session_count ? `avg ${avgSessionMin < 1 ? `${Math.round(avgSessionMin * 60)} s` : `${avgSessionMin.toFixed(1)} min`} per session` : "No sessions in range"}</div></div>
          </div>
          <div className="card chart-card">
            <div className="row-between chart-heading">
              <div><h3>CPU package energy</h3><p className="muted small">Energy is CPU package energy measured via RAPL; not whole-system wall power.</p></div>
              <div className="row chart-controls">
                <span className={`live-reading ${latestFresh ? "fresh" : "stale"}`} title={latestMeasurement ? `Latest reading ${fmtDate(latestMeasurement.timestamp)}` : "No readings"}>Latest {latestLabel}</span>
                <div className="seg small-seg" role="group" aria-label="Chart scale">
                  <button type="button" className={chartScale === "average" ? "on" : ""} onClick={() => setChartScale("average")}>Average</button>
                  <button type="button" className={chartScale === "peak" ? "on" : ""} onClick={() => setChartScale("peak")}>Peak</button>
                </div>
                <select className="bucket-select" value={bucket} onChange={(e) => setBucketMode(e.target.value as "hour" | "day")} aria-label="Bucket size">
                  <option value="hour">Per hour</option>
                  <option value="day">Per day</option>
                </select>
              </div>
            </div>
            <div className="chart-wrap">
              {chartData.filter(p => !p.gap).length === 0 ? <div className="empty-state">No measurements in this reporting range.</div> : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 8, right: 14, left: 0, bottom: 0 }}>
                    <defs><linearGradient id="energyFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={chartColors.series1} stopOpacity={0.24} /><stop offset="95%" stopColor={chartColors.series1} stopOpacity={0.02} /></linearGradient></defs>
                    <CartesianGrid vertical={false} stroke={chartColors.grid} strokeDasharray="3 4" />
                    <XAxis dataKey="time_ms" type="number" scale="time" domain={chartData.length === 1 ? [chartData[0].time_ms - (BUCKET_MS[bucket] ?? 3600000), chartData[0].time_ms + (BUCKET_MS[bucket] ?? 3600000)] : ["dataMin", "dataMax"]} ticks={axisTicks} interval={0} tickFormatter={(value: number) => new Date(value).toLocaleString([], { month: "short", day: "numeric", hour: bucket === "day" ? undefined : "numeric" })} tick={{ fontSize: 11, fill: chartColors.tick }} />
                    <YAxis tick={{ fontSize: 11, fill: chartColors.tick }} width={60} tickFormatter={(value: number) => `${Number(value).toFixed(2)}`} domain={chartScale === "average" ? [0, chartCap] : [0, "auto"]} allowDataOverflow={chartScale === "average"} label={{ value: "Wh", angle: -90, position: "insideLeft", fill: chartColors.tick, fontSize: 11 }} />
                    <Tooltip content={<EnergyTooltip />} />
                    <Area type="monotone" dataKey="energy_wh" name="CPU package energy" stroke={chartColors.series1} strokeWidth={2} fill="url(#energyFill)" activeDot={{ r: 4 }} dot={chartData.filter(p=>!p.gap).length === 1 ? { r: 3, fill: chartColors.series1 } : false} connectNulls={false} />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
            {peakPoint && <p className="muted small chart-note">Peak {(peakPoint.cpu_package_energy_joules_sum / 3600).toFixed(2)} Wh ({peakPoint.cpu_package_power_watts_avg.toFixed(1)} W avg) at {fmtDate(peakPoint.bucket_start)}. Gaps indicate no measurements received.</p>}
          </div>
        </>
      )}

      {!loading && !error && tab === "sessions" && (
        <section className="card table-card">
          <div className="row-between table-heading"><div><h3>Session history</h3><p className="muted small">Session totals are calculated from measurements in the selected range.</p></div><label className="filter-toggle"><input type="checkbox" checked={hideShort} onChange={(event) => setHideShort(event.target.checked)} />Hide sessions under 30 s</label></div>
          <div className="table-scroll"><table className="compact-table sessions-table">
            <thead><tr><th>Started</th><th>Status</th><th className="numeric">Duration</th><th className="numeric">Energy (Wh)</th><th className="numeric">Average Power (W)</th><th className="numeric">Peak Power (W)</th><th className="numeric">Estimated CO₂e</th></tr></thead>
            <tbody>{visibleSessions.map((session) => {
              const legacy = session.session_id === "legacy";
              const target = `/devices/${encodeURIComponent(id)}/sessions/${encodeURIComponent(session.session_id)}`;
              const interrupted = session.status === "interrupted";
              const statusLabel = session.is_active ? "Active" : interrupted ? "Recovered (interrupted)" : "Ended";
              return <tr key={session.session_id} className="clickable-row" onClick={() => navigate(target)} onKeyDown={(event) => { if (event.key === "Enter") navigate(target); }} tabIndex={0}>
                <td><Link className="session-start" to={target} onClick={(event) => event.stopPropagation()}>{fmtDate(session.started_at)}</Link><div className="row-badges">{legacy && <span className="legacy-badge">Before sessions (legacy)</span>}</div></td>
                <td><span className={`status-badge ${session.is_active ? "reporting" : interrupted ? "delayed" : "offline"}`} title={session.end_reason ? `End reason: ${session.end_reason}` : statusLabel}><span className={`dot ${session.is_active ? "ok" : interrupted ? "warn" : "idle"}`} aria-hidden="true" />{statusLabel}</span></td>
                <td className="numeric">{fmtDuration(session.duration_seconds)}</td>
                <td className="numeric">{(session.total_energy_joules / 3600).toFixed(2)}</td>
                <td className="numeric">{session.avg_power_watts.toFixed(2)}</td>
                <td className="numeric">{session.peak_power_watts.toFixed(2)}</td>
                <td className="numeric">{fmtCO2e(session.total_co2e_grams)}</td>
              </tr>;
            })}
            {visibleSessions.length === 0 && <tr><td colSpan={7} className="empty-table">{sessions.length === 0 ? "No sessions in this reporting range." : "No sessions match the duration filter."}</td></tr>}</tbody>
          </table></div>
          {shownSessions.length > 10 && <button className="button-secondary show-more" onClick={() => setShowAllSessions((value) => !value)}>{showAllSessions ? "Show fewer" : `Show all (${shownSessions.length})`}</button>}
        </section>
      )}

      {tab === "raw" && (
        <section className="card table-card">
          <div className="row-between table-heading">
            <div>
              <h3>Raw measurements</h3>
              <p className="muted small">Showing {rows.length.toLocaleString()} loaded {rows.length === 1 ? "record" : "records"}{!rawSession && !rawFrom && !rawTo && summary?.measurement_count != null ? ` of ${summary.measurement_count.toLocaleString()}` : ""}. Loaded-rows CSV exports only rows currently shown.</p>
            </div>
            <div className="row">
              <button className="button-secondary" onClick={() => setRawRevision((value) => value + 1)}>Refresh data</button>
              <button className="button-secondary" disabled={!rows.length} onClick={() => downloadCsv(rows, device?.device_name || id)}>Export loaded rows CSV</button>
              <button className="button-secondary" disabled={!!rawExportProgress} onClick={() => void exportFullRange({ ...rawParams, limit: 500 }, device?.device_name || id, setRawExportProgress)}>{rawExportProgress ?? "Export full range CSV"}</button>
            </div>
          </div>
          <div className="row raw-filters">
            <label className="filter-field"><span className="filter-label">Session</span>
              <select value={rawSession} onChange={(event) => setRawSession(event.target.value)}>
                <option value="">All sessions</option>
                {sessions.map((s) => <option key={s.session_id} value={s.session_id}>{fmtDate(s.started_at)} · {shortId(s.session_id, 8)} ({s.sample_count.toLocaleString()} samples)</option>)}
                <option value="legacy">Legacy (before sessions)</option>
              </select>
            </label>
            <label className="filter-field"><span className="filter-label">From</span><input type="datetime-local" value={rawFrom} onChange={(event) => setRawFrom(event.target.value)} /></label>
            <label className="filter-field"><span className="filter-label">To</span><input type="datetime-local" value={rawTo} onChange={(event) => setRawTo(event.target.value)} /></label>
            {(rawSession || rawFrom || rawTo) && <button type="button" className="button-secondary" onClick={() => { setRawSession(""); setRawFrom(""); setRawTo(""); }}>Clear filters</button>}
          </div>
          {rawError && <div className="note error" role="alert">{rawError}</div>}
          {loadingRaw ? <div className="empty-state">Loading measurements…</div> : <div className="table-scroll"><table className="compact-table raw-table">
            <thead><tr><th>Timestamp</th><th>Session</th><th className="numeric">Energy (J)</th><th className="numeric">CPU Package Power (W)</th><th className="numeric">Estimated CO₂e</th></tr></thead>
            <tbody>{rows.map((row) => {
              const uploadDelay = new Date(row.received_at).getTime() - new Date(row.timestamp).getTime();
              const sessionId = row.session_id || "legacy";
              const sessionTarget = `/devices/${encodeURIComponent(id)}/sessions/${encodeURIComponent(sessionId)}`;
              return <tr key={row.id}>
                <td>{fmtDate(row.timestamp)}{uploadDelay > 60_000 && <span className="upload-delay">Received {fmtDuration(uploadDelay / 1000)} later</span>}</td>
                <td>{sessionId === "legacy" ? <span className="legacy-badge">Legacy</span> : <Link className="session-start" to={sessionTarget} title={sessionId}>{shortId(sessionId, 8)}</Link>}</td>
                <td className="numeric">{row.energy_joules.toFixed(3)}</td>
                <td className="numeric">{row.power_watts.toFixed(2)}</td>
                <td className="numeric">{fmtCO2e(row.carbon_emissions * 1000)}</td>
              </tr>;
            })}
            {!rows.length && <tr><td colSpan={5} className="empty-table">No measurements in this range.</td></tr>}</tbody>
          </table></div>}
          {cursor && <button className="button-secondary show-more" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? "Loading…" : "Load more"}</button>}
        </section>
      )}
    </div>
  );
}
