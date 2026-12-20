import { apiGet } from "./client";
import type { Device, MeasurementPage, SessionDetail, SessionSummary, Summary, TimeseriesPoint } from "./types";

export const getSummary = () => apiGet<Summary>("/api/admin/measurements/summary");
export const getDevices = () => apiGet<Device[]>("/api/admin/devices");
export const getMeasurements = (p: { device_id?: string; session_id?: string; limit?: number; before_timestamp?: string; before_id?: number }) =>
  apiGet<MeasurementPage>("/api/admin/measurements", p);
export const getTimeseries = (p: { device_id?: string; session_id?: string; bucket?: string; from?: string; to?: string }) =>
  apiGet<TimeseriesPoint[]>("/api/admin/measurements/timeseries", p);
export const getSessions = (p: { device_id?: string; limit?: number } = {}) =>
  apiGet<SessionSummary[]>("/api/admin/sessions", p);
export const getSessionDetail = (deviceId: string, sessionId: string) =>
  apiGet<SessionDetail>(`/api/admin/sessions/${encodeURIComponent(deviceId)}/${encodeURIComponent(sessionId)}`);
export const getHealth = () => apiGet<{ ok: boolean; service: string }>("/api/health");
