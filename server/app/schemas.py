import math
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MAX_FUTURE_SKEW_SECONDS = 300
MIN_TIMESTAMP = datetime(2000, 1, 1, tzinfo=timezone.utc)
MAX_INTERVAL_SECONDS = 3600.0
MAX_POWER_WATTS = 100_000.0
MAX_ENERGY_JOULES = MAX_POWER_WATTS * MAX_INTERVAL_SECONDS
MAX_EMISSION_FACTOR = 10.0
REL_TOLERANCE = 1e-6
ABS_TOLERANCE = 1e-9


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
    energy_joules: float = Field(ge=0, le=MAX_ENERGY_JOULES, allow_inf_nan=False)
    interval_seconds: float = Field(gt=0, le=MAX_INTERVAL_SECONDS, allow_inf_nan=False)
    energy_kwh: float = Field(ge=0, allow_inf_nan=False)
    power_watts: float = Field(ge=0, le=MAX_POWER_WATTS, allow_inf_nan=False)
    carbon_emissions: float = Field(ge=0, allow_inf_nan=False)
    emission_factor: float = Field(ge=0, le=MAX_EMISSION_FACTOR, allow_inf_nan=False)
    sync_status: Optional[str] = None

    @field_validator("timestamp")
    @classmethod
    def validate_timestamp(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("timestamp must include a timezone")
        if value < MIN_TIMESTAMP:
            raise ValueError("timestamp is too old")
        if value > datetime.now(timezone.utc) + timedelta(seconds=MAX_FUTURE_SKEW_SECONDS):
            raise ValueError("timestamp is too far in the future")
        return value

    @model_validator(mode="after")
    def validate_physical_consistency(self) -> "MeasurementIn":
        expected_kwh = self.energy_joules / 3_600_000.0
        if not math.isclose(self.energy_kwh, expected_kwh, rel_tol=REL_TOLERANCE, abs_tol=ABS_TOLERANCE):
            raise ValueError("energy_kwh does not match energy_joules")

        expected_power = self.energy_joules / self.interval_seconds
        if not math.isclose(self.power_watts, expected_power, rel_tol=REL_TOLERANCE, abs_tol=ABS_TOLERANCE):
            raise ValueError("power_watts does not match energy_joules and interval_seconds")

        expected_carbon = self.energy_kwh * self.emission_factor
        if not math.isclose(self.carbon_emissions, expected_carbon, rel_tol=REL_TOLERANCE, abs_tol=ABS_TOLERANCE):
            raise ValueError("carbon_emissions does not match energy_kwh and emission_factor")

        return self


class SessionIn(BaseModel):
    session_id: str = Field(min_length=1, max_length=64)
    status: str = Field(default="ongoing", max_length=32)
    end_reason: Optional[str] = Field(default=None, max_length=64)
    started_at: Optional[datetime] = None
    ended_at: Optional[datetime] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    @field_validator("status")
    @classmethod
    def validate_status(cls, value: str) -> str:
        allowed = {"ongoing", "completed", "interrupted"}
        if value not in allowed:
            raise ValueError("invalid session status")
        return value

    @field_validator("started_at", "ended_at", "created_at", "updated_at")
    @classmethod
    def validate_optional_ts(cls, value: Optional[datetime]) -> Optional[datetime]:
        if value is None:
            return value
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("session timestamps must include a timezone")
        return value


class IngestRequest(BaseModel):
    device_id: str = Field(min_length=1, max_length=128)
    records: List[MeasurementIn] = Field(default_factory=list)
    sessions: List[SessionIn] = Field(default_factory=list)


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
    total_cpu_package_energy_kwh: float = 0.0
    total_cpu_package_energy_joules: float = 0.0
    total_estimated_operational_co2e_grams: float = 0.0
    avg_power_watts: float = 0.0
    measurement_count: int = 0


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
    next_after_id: Optional[int] = None


class TimeseriesPoint(BaseModel):
    bucket_start: datetime
    cpu_package_energy_joules_sum: float
    cpu_package_energy_kwh_sum: float
    cpu_package_power_watts_avg: float
    estimated_operational_co2e_grams_sum: float
    sample_count: int


class DeviceRangeSummary(BaseModel):
    measurement_count: int
    session_count: int
    total_energy_joules: float
    total_co2e_grams: float
    interval_seconds: float
    average_power_watts: float
    peak_power_watts: float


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
    is_active: bool = False
    status: str = "completed"
    end_reason: Optional[str] = None


class SessionDetailOut(SessionOut):
    measurements: List[MeasurementOut] = Field(default_factory=list)
