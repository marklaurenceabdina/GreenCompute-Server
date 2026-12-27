export type DeviceStatus = 'reporting' | 'delayed' | 'offline' | string;

export type Device = {
  device_id: string;
  device_name: string;
  pc_group: string;
  department: string;
  location: string;
  active: boolean;
  created_at: string | null;
  last_seen_at: string | null;
  latest_measurement_at: string | null;
  status: DeviceStatus;
  total_cpu_package_energy_kwh?: number;
  total_cpu_package_energy_joules?: number;
  total_estimated_operational_co2e_grams?: number;
  avg_power_watts?: number;
  measurement_count?: number;
};

export type DevicePage = { items: Device[]; total: number; limit: number; offset: number };
export type DeviceFilterOptions = { departments: string[]; pc_groups: string[]; locations: string[]; statuses: string[] };

export type Summary = {
  measurements: number;
  devices_registered: number;
  devices_reporting: number;
  devices_active_reporting: number;
  total_cpu_package_energy_joules: number;
  total_cpu_package_energy_kwh: number;
  total_estimated_operational_co2e_grams: number;
  first_measurement_at: string | null;
  latest_measurement_at: string | null;
  metric_note: string;
};

export type Measurement = {
  id: number;
  record_uuid: string;
  session_id?: string;
  device_id: string;
  device_name: string;
  pc_group: string;
  department: string;
  location: string;
  timestamp: string;
  received_at: string;
  energy_joules: number;
  interval_seconds: number;
  energy_kwh: number;
  power_watts: number;
  carbon_emissions: number;
  emission_factor: number;
  record_kind: string;
};

export type MeasurementPage = {
  items: Measurement[];
  next_before_timestamp: string | null;
  next_before_id: number | null;
  next_after_id?: number | null;
};

export type TimeseriesPoint = {
  bucket_start: string;
  cpu_package_energy_joules_sum: number;
  cpu_package_energy_kwh_sum: number;
  cpu_package_power_watts_avg: number;
  estimated_operational_co2e_grams_sum: number;
  sample_count: number;
};

export type DeviceRangeSummary = {
  measurement_count: number;
  session_count: number;
  total_energy_joules: number;
  total_co2e_grams: number;
  interval_seconds: number;
  average_power_watts: number;
  peak_power_watts: number;
};

export type SessionSummary = {
  session_id: string;
  device_id: string;
  device_name: string;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  sample_count: number;
  total_energy_joules: number;
  total_energy_kwh: number;
  avg_power_watts: number;
  peak_power_watts: number;
  total_co2e_grams: number;
  is_active: boolean;
  status?: "ongoing" | "completed" | "interrupted" | string;
  end_reason?: string | null;
};

export type SessionDetail = SessionSummary & {
  measurements: Measurement[];
};
