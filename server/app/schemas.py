from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class MeasurementIn(BaseModel):
    record_id: Optional[int] = None
    record_uuid: str = Field(min_length=1, max_length=64)
    session_id: str = Field(default="", max_length=64)
    device_id: str = Field(min_length=1, max_length=128)
    device_name: str = Field(default="", max_length=100)
    pc_group: str = Field(default="", max_length=100)
    department: str = Field(default="", max_length=100)
    location: str = Field(default="", max_length=160)
    timestamp: datetime
    energy_joules: float
    interval_seconds: float
    energy_kwh: float
    power_watts: float
    carbon_emissions: float
    emission_factor: float
    sync_status: Optional[str] = None


class IngestRequest(BaseModel):
    device_id: str = Field(min_length=1, max_length=128)
    records: List[MeasurementIn] = Field(default_factory=list)


class IngestResponse(BaseModel):
    ok: bool = True
    accepted_record_uuids: List[str] = Field(default_factory=list)
    received: int = 0
    inserted: int = 0
    duplicates: int = 0


class DeviceCreate(BaseModel):
    device_id: str = Field(min_length=1, max_length=128)
    device_name: str = ""
    pc_group: str = ""
    department: str = ""
    location: str = ""
    token: str = Field(min_length=8, max_length=256)
    active: bool = True


class DeviceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    device_id: str
    device_name: str
    pc_group: str
    department: str
    location: str
    active: bool
    created_at: Optional[datetime] = None
    last_seen_at: Optional[datetime] = None
    latest_measurement_at: Optional[datetime] = None
    status: str = "registered"


class MeasurementOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    record_uuid: str
    session_id: str = ""
    device_id: str
    device_name: str
    pc_group: str
    department: str
    location: str
    timestamp: datetime
    received_at: datetime
    energy_joules: float
    interval_seconds: float
    energy_kwh: float
    power_watts: float
    carbon_emissions: float
    emission_factor: float
    record_kind: str


class MeasurementPage(BaseModel):
    items: List[MeasurementOut]
    next_before_timestamp: Optional[datetime] = None
    next_before_id: Optional[int] = None


class TimeseriesPoint(BaseModel):
    bucket_start: datetime
    cpu_package_energy_joules_sum: float
    cpu_package_energy_kwh_sum: float
    cpu_package_power_watts_avg: float
    estimated_operational_co2e_grams_sum: float
    sample_count: int


class SummaryOut(BaseModel):
    measurements: int
    devices_registered: int
    devices_reporting: int
    devices_active_reporting: int
    total_cpu_package_energy_joules: float
    total_cpu_package_energy_kwh: float
    total_estimated_operational_co2e_grams: float
    first_measurement_at: Optional[datetime] = None
    latest_measurement_at: Optional[datetime] = None
    metric_note: str


class SessionOut(BaseModel):
    session_id: str
    device_id: str
    device_name: str
    started_at: datetime
    ended_at: datetime
    duration_seconds: float
    sample_count: int
    total_energy_joules: float
    total_energy_kwh: float
    avg_power_watts: float
    peak_power_watts: float
    total_co2e_grams: float


class SessionDetailOut(SessionOut):
    measurements: List[MeasurementOut] = Field(default_factory=list)
