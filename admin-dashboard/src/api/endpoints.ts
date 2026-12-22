import { apiGet } from "./client";
import type { Device, DeviceFilterOptions, DevicePage, DeviceRangeSummary, MeasurementPage, SessionDetail, SessionSummary, Summary, TimeseriesPoint } from "./types";

export type FilterParams = {
  q?: string; department?: string[]; pc_group?: string[]; location?: string[]; status?: string[];
  from?: string; to?: string;
};

function flat(p: Record<string, unknown>) {
  const out: Record<string, string | number | boolean | null | undefined | string[]> = {};
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) { if (v.length) out[k] = v as string[]; continue; }
    out[k] = v as any;
  }
  return out;
}

export const getSummary = (p: FilterParams = {}) => apiGet<Summary>("/api/admin/measurements/summary", flat(p) as any);
export const getDevices = () => apiGet<Device[]>("/api/admin/devices");
export const queryDevices = (p: FilterParams & { sort?: string; order?: string; limit?: number; offset?: number } = {}) =>
  apiGet<DevicePage>("/api/admin/devices/query", flat(p) as any);
export const getDeviceFilterOptions = () => apiGet<DeviceFilterOptions>("/api/admin/devices/options");
export const getMeasurements = (p: { device_id?: string; session_id?: string; limit?: number; before_timestamp?: string; before_id?: number; after_id?: number; from?: string; to?: string } & FilterParams) =>
  apiGet<MeasurementPage>("/api/admin/measurements", flat(p) as any);
export const getTimeseries = (p: { device_id?: string; session_id?: string; bucket?: string; from?: string; to?: string } & FilterParams) =>
  apiGet<TimeseriesPoint[]>("/api/admin/measurements/timeseries", flat(p) as any);
export const getSessions = (p: { device_id?: string; limit?: number; from?: string; to?: string } & FilterParams = {}) =>
  apiGet<SessionSummary[]>("/api/admin/sessions", flat(p) as any);
export const getDeviceRangeSummary = (deviceId: string, p: { from: string; to: string }) =>
  apiGet<DeviceRangeSummary>(`/api/admin/devices/${encodeURIComponent(deviceId)}/range-summary`, p);
export const getSessionDetail = (deviceId: string, sessionId: string) =>
  apiGet<SessionDetail>(`/api/admin/sessions/${encodeURIComponent(deviceId)}/${encodeURIComponent(sessionId)}`);
export const getHealth = () => apiGet<{ ok: boolean; service: string }>("/api/health");
