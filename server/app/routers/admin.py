from datetime import datetime, timedelta, timezone
from typing import Optional

import asyncio
from queue import Empty

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import and_, case, desc, func, or_, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import SessionLocal
from ..event_hub import subscribe, unsubscribe
from ..models import Device, Measurement, MonitoringSession
from ..schemas import (
    DeviceCreate, DeviceOut, DeviceRangeSummary, MeasurementOut, MeasurementPage, SessionDetailOut, SessionOut, SummaryOut, TimeseriesPoint
)

router = APIRouter(prefix="/api/admin", tags=["admin"])


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def require_admin(x_api_key: str | None = Header(default=None)):
    if not x_api_key or x_api_key != settings.admin_api_key:
        raise HTTPException(status_code=401, detail="Invalid admin key")


def _parse_dt(value: Optional[datetime], name: str) -> Optional[datetime]:
    if value is None:
        return None
    if value.tzinfo is None:
        raise HTTPException(status_code=422, detail=f"{name} must include timezone")
    return value.astimezone(timezone.utc)


def _parse_date_range(from_ts: Optional[datetime], to_ts: Optional[datetime]) -> tuple[Optional[datetime], Optional[datetime]]:
    from_ts = _parse_dt(from_ts, "from")
    to_ts = _parse_dt(to_ts, "to")
    if from_ts and to_ts and from_ts >= to_ts:
        raise HTTPException(status_code=422, detail="from must be earlier than to")
    return from_ts, to_ts


def _clean_str_list(values: list[str]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for raw in values:
        for v in (raw or "").split(","):
            vv = v.strip()
            if vv and vv not in seen:
                seen.add(vv)
                out.append(vv)
    return out


def _status_clause(statuses: list[str]):
    now = _utcnow()
    reporting_cutoff = now - timedelta(seconds=DELAYED_AFTER_SECONDS)
    delayed_cutoff = now - timedelta(seconds=OFFLINE_AFTER_SECONDS)
    clauses = []
    for st in statuses:
        if st == "reporting":
            clauses.append(Device.last_seen_at.is_not(None) & (Device.last_seen_at >= reporting_cutoff))
        elif st == "delayed":
            clauses.append(Device.last_seen_at.is_not(None) & (Device.last_seen_at < reporting_cutoff) & (Device.last_seen_at >= delayed_cutoff))
        elif st == "offline":
            clauses.append(Device.last_seen_at.is_(None) | (Device.last_seen_at < delayed_cutoff))
    return clauses


def _apply_device_filters(stmt, *, q: Optional[str], departments: list[str], pc_groups: list[str], locations: list[str], statuses: list[str]):
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(
            func.lower(Device.device_name).like(like)
            | func.lower(Device.device_id).like(like)
            | func.lower(Device.department).like(like)
            | func.lower(Device.pc_group).like(like)
            | func.lower(Device.location).like(like)
        )
    if departments:
        stmt = stmt.where(Device.department.in_(departments))
    if pc_groups:
        stmt = stmt.where(Device.pc_group.in_(pc_groups))
    if locations:
        stmt = stmt.where(Device.location.in_(locations))
    if statuses:
        clauses = _status_clause(statuses)
        if clauses:
            stmt = stmt.where(or_(*clauses))
    return stmt


def _measurement_device_filters(*, q: Optional[str], departments: list[str], pc_groups: list[str], locations: list[str], statuses: list[str], device_ids: list[str] | None = None):
    conds = []
    if q:
        like = f"%{q.lower()}%"
        conds.append(
            func.lower(Measurement.device_name).like(like)
            | func.lower(Measurement.device_id).like(like)
            | func.lower(Measurement.department).like(like)
            | func.lower(Measurement.pc_group).like(like)
            | func.lower(Measurement.location).like(like)
        )
    if departments:
        conds.append(Measurement.department.in_(departments))
    if pc_groups:
        conds.append(Measurement.pc_group.in_(pc_groups))
    if locations:
        conds.append(Measurement.location.in_(locations))
    if device_ids:
        conds.append(Measurement.device_id.in_(device_ids))
    if statuses:
        # Current status is a device property; apply via device table join/subquery.
        status_stmt = select(Device.device_id)
        status_stmt = status_stmt.where(or_(*_status_clause(statuses)))
        conds.append(Measurement.device_id.in_(status_stmt))
    return conds


async def admin_event_stream():
    subscriber = subscribe()
    try:
        yield ": connected\n\n"
        while True:
            try:
                message = await asyncio.to_thread(
                    subscriber.get,
                    True,
                    15,
                )
                yield (
                    "event: measurements_updated\n"
                    f"data: {message}\n\n"
                )
            except Empty:
                yield ": keep-alive\n\n"
    finally:
        unsubscribe(subscriber)


@router.get("/events")
async def stream_admin_events(
    _: None = Depends(require_admin),
):
    return StreamingResponse(
        admin_event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# Communication status thresholds (server-side; used by Overview/Devices/Reports).
# Reporting: last contact (last_seen_at heartbeat/ingest) within 5 minutes.
# Delayed:   last contact older than 5 minutes but within 30 minutes.
# Offline:   no contact for over 30 minutes, or never seen.
# Historical reports must distinguish current communication status from
# whether a device produced measurements inside the selected date range.
DELAYED_AFTER_SECONDS = 300
OFFLINE_AFTER_SECONDS = 1800
DEVICE_STATUSES = ("reporting", "delayed", "offline")


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_dt(value: Optional[datetime]) -> Optional[datetime]:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def device_status(last_seen: Optional[datetime], latest: Optional[datetime] = None) -> str:
    ref = _normalize_dt(last_seen or latest)
    if ref is None:
        return "offline"
    age = (_utcnow() - ref).total_seconds()
    if age <= DELAYED_AFTER_SECONDS:
        return "reporting"
    if age <= OFFLINE_AFTER_SECONDS:
        return "delayed"
    return "offline"


def active_session_id(db: Session, device_id: str) -> Optional[str]:
    device = db.execute(select(Device).where(Device.device_id == device_id)).scalar_one_or_none()
    if device is None or device_status(device.last_seen_at, None) != "reporting":
        return None
    latest_session = db.execute(
        select(Measurement.session_id)
        .where(Measurement.device_id == device_id)
        .order_by(desc(Measurement.timestamp), desc(Measurement.id))
        .limit(1)
    ).scalar_one_or_none()
    return latest_session or "legacy"


@router.post("/devices", response_model=DeviceOut)
def upsert_device(payload: DeviceCreate, _: None = Depends(require_admin), db: Session = Depends(get_db)):
    device = db.execute(select(Device).where(Device.device_id == payload.device_id)).scalar_one_or_none()
    if device is None:
        device = Device(device_id=payload.device_id)
        db.add(device)
    device.device_name = payload.device_name
    device.pc_group = payload.pc_group
    device.department = payload.department
    device.location = payload.location
    device.token = payload.token
    device.active = payload.active
    db.commit()
    db.refresh(device)
    latest = db.execute(select(func.max(Measurement.timestamp)).where(Measurement.device_id == device.device_id)).scalar_one()
    return DeviceOut(
        device_id=device.device_id,
        device_name=device.device_name,
        pc_group=device.pc_group,
        department=device.department,
        location=device.location,
        active=device.active,
        created_at=device.created_at,
        last_seen_at=device.last_seen_at,
        latest_measurement_at=latest,
        status=device_status(device.last_seen_at, latest),
    )


class DevicePageOut(BaseModel):
    items: list[DeviceOut]
    total: int
    limit: int
    offset: int


@router.get("/devices/options")
def device_filter_options(_: None = Depends(require_admin), db: Session = Depends(get_db)):
    def vals(col):
        rows = db.execute(select(func.distinct(col)).where(col.is_not(None), col != "").order_by(col.asc())).scalars().all()
        return [v for v in rows if str(v).strip()]
    return {
        "departments": vals(Device.department),
        "pc_groups": vals(Device.pc_group),
        "locations": vals(Device.location),
        "statuses": list(DEVICE_STATUSES),
    }


@router.get("/devices", response_model=list[DeviceOut])
def list_devices(_: None = Depends(require_admin), db: Session = Depends(get_db)):
    items, _total = _query_devices_page(db, q=None, departments=[], pc_groups=[], locations=[], statuses=[], sort="name", order="asc", limit=10000, offset=0, from_ts=None, to_ts=None)
    return items


def _query_devices_page(db: Session, *, q: Optional[str], departments: list[str], pc_groups: list[str], locations: list[str], statuses: list[str], sort: str, order: str, limit: int, offset: int, from_ts: Optional[datetime], to_ts: Optional[datetime]):
    # Aggregate measurements per device (optionally within date range). Date range and metadata filters
    # apply to measurements; device status remains current communication status.
    mconds = _measurement_device_filters(q=q, departments=departments, pc_groups=pc_groups, locations=locations, statuses=[], device_ids=None)
    if from_ts:
        mconds.append(Measurement.timestamp >= from_ts)
    if to_ts:
        mconds.append(Measurement.timestamp <= to_ts)
    m = select(
        Measurement.device_id.label("device_id"),
        func.max(Measurement.timestamp).label("latest_measurement_at"),
        func.coalesce(func.sum(Measurement.energy_joules), 0.0).label("energy_joules"),
        func.coalesce(func.sum(Measurement.carbon_emissions), 0.0).label("co2e_kg"),
        func.coalesce(func.sum(Measurement.interval_seconds), 0.0).label("interval_seconds"),
        func.count(Measurement.id).label("measurement_count"),
    )
    if mconds:
        m = m.where(and_(*mconds))
    m = m.group_by(Measurement.device_id).subquery()

    energy_kwh = (m.c.energy_joules / 3_600_000.0)
    avg_power = case((m.c.interval_seconds > 0, m.c.energy_joules / m.c.interval_seconds), else_=0.0)
    co2e_g = (m.c.co2e_kg * 1000.0)

    base = select(
        Device,
        m.c.latest_measurement_at,
        func.coalesce(energy_kwh, 0.0).label("total_cpu_package_energy_kwh"),
        func.coalesce(m.c.energy_joules, 0.0).label("total_cpu_package_energy_joules"),
        func.coalesce(co2e_g, 0.0).label("total_estimated_operational_co2e_grams"),
        func.coalesce(avg_power, 0.0).label("avg_power_watts"),
        func.coalesce(m.c.measurement_count, 0).label("measurement_count"),
    ).outerjoin(m, m.c.device_id == Device.device_id)

    base = _apply_device_filters(base, q=q, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses)

    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()

    sort_map = {
        "name": func.lower(func.coalesce(Device.device_name, Device.device_id)),
        "latest_activity": func.coalesce(m.c.latest_measurement_at, Device.last_seen_at),
        "energy": func.coalesce(m.c.energy_joules, 0.0),
        "co2e": func.coalesce(m.c.co2e_kg, 0.0),
        "avg_power": func.coalesce(avg_power, 0.0),
    }
    sort_col = sort_map.get(sort, sort_map["name"])
    primary = sort_col.desc() if order == "desc" else sort_col.asc()
    # deterministic secondary
    secondary = Device.device_id.asc()
    rows = db.execute(base.order_by(primary, secondary).limit(limit).offset(offset)).all()

    items = []
    for d, latest, energy_kwh_v, energy_j_v, co2e_g_v, avg_power_v, meas_count in rows:
        items.append(DeviceOut(
            device_id=d.device_id,
            device_name=d.device_name,
            pc_group=d.pc_group,
            department=d.department,
            location=d.location,
            active=d.active,
            created_at=d.created_at,
            last_seen_at=d.last_seen_at,
            latest_measurement_at=latest,
            status=device_status(d.last_seen_at, latest),
            total_cpu_package_energy_kwh=float(energy_kwh_v or 0.0),
            total_cpu_package_energy_joules=float(energy_j_v or 0.0),
            total_estimated_operational_co2e_grams=float(co2e_g_v or 0.0),
            avg_power_watts=float(avg_power_v or 0.0),
            measurement_count=int(meas_count or 0),
        ))
    return items, total



@router.get("/devices/query", response_model=DevicePageOut)
def query_devices(
    q: Optional[str] = None,
    department: list[str] = Query(default=[]),
    pc_group: list[str] = Query(default=[]),
    location: list[str] = Query(default=[]),
    status: list[str] = Query(default=[]),
    sort: str = Query(default="name", pattern="^(name|latest_activity|energy|co2e|avg_power)$"),
    order: str = Query(default="asc", pattern="^(asc|desc)$"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    from_ts: Optional[datetime] = Query(default=None, alias="from"),
    to_ts: Optional[datetime] = Query(default=None, alias="to"),
    _: None = Depends(require_admin),
    db: Session = Depends(get_db),
):
    departments = _clean_str_list(department)
    pc_groups = _clean_str_list(pc_group)
    locations = _clean_str_list(location)
    statuses = [s.lower() for s in _clean_str_list(status)]
    bad = [s for s in statuses if s not in DEVICE_STATUSES]
    if bad:
        raise HTTPException(status_code=422, detail=f"Invalid status: {bad[0]}")
    from_ts, to_ts = _parse_date_range(from_ts, to_ts)
    items, total = _query_devices_page(db, q=(q or "").strip() or None, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses, sort=sort, order=order, limit=limit, offset=offset, from_ts=from_ts, to_ts=to_ts)
    return DevicePageOut(items=items, total=total, limit=limit, offset=offset)


def _resolve_filtered_device_ids(db: Session, *, q: Optional[str], departments: list[str], pc_groups: list[str], locations: list[str], statuses: list[str]) -> list[str] | None:
    if not (q or departments or pc_groups or locations or statuses):
        return None
    stmt = select(Device.device_id)
    stmt = _apply_device_filters(stmt, q=q, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses)
    return list(db.execute(stmt).scalars().all())


def _filter_args(
    q: Optional[str], department: list[str], pc_group: list[str], location: list[str], status: list[str], from_ts: Optional[datetime], to_ts: Optional[datetime]
):
    departments = _clean_str_list(department)
    pc_groups = _clean_str_list(pc_group)
    locations = _clean_str_list(location)
    statuses = [s.lower() for s in _clean_str_list(status)]
    bad = [s for s in statuses if s not in DEVICE_STATUSES]
    if bad:
        raise HTTPException(status_code=422, detail=f"Invalid status: {bad[0]}")
    from_ts, to_ts = _parse_date_range(from_ts, to_ts)
    return (q or "").strip() or None, departments, pc_groups, locations, statuses, from_ts, to_ts


@router.get("/measurements/summary", response_model=SummaryOut)
def summary(
    q: Optional[str] = None,
    department: list[str] = Query(default=[]),
    pc_group: list[str] = Query(default=[]),
    location: list[str] = Query(default=[]),
    status: list[str] = Query(default=[]),
    from_ts: Optional[datetime] = Query(default=None, alias="from"),
    to_ts: Optional[datetime] = Query(default=None, alias="to"),
    _: None = Depends(require_admin),
    db: Session = Depends(get_db),
):
    q, departments, pc_groups, locations, statuses, from_ts, to_ts = _filter_args(q, department, pc_group, location, status, from_ts, to_ts)
    device_ids = _resolve_filtered_device_ids(db, q=q, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses)

    conds = _measurement_device_filters(q=q, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses, device_ids=device_ids)
    if from_ts:
        conds.append(Measurement.timestamp >= from_ts)
    if to_ts:
        conds.append(Measurement.timestamp <= to_ts)
    where = and_(*conds) if conds else None

    def msel(*cols):
        stmt = select(*cols).select_from(Measurement)
        return stmt.where(where) if where is not None else stmt

    total = db.execute(msel(func.count(Measurement.id))).scalar_one()
    energy_j = float(db.execute(msel(func.coalesce(func.sum(Measurement.energy_joules), 0.0))).scalar_one() or 0.0)
    co2_g = float(db.execute(msel(func.coalesce(func.sum(Measurement.carbon_emissions), 0.0))).scalar_one() or 0.0) * 1000.0
    first_ts = db.execute(msel(func.min(Measurement.timestamp))).scalar_one()
    latest_ts = db.execute(msel(func.max(Measurement.timestamp))).scalar_one()

    dstmt = select(func.count()).select_from(Device)
    dstmt = _apply_device_filters(dstmt, q=q, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses)
    devices_registered = db.execute(dstmt).scalar_one()

    latest_per_device = select(Measurement.device_id).select_from(Measurement)
    if where is not None:
        latest_per_device = latest_per_device.where(where)
    latest_per_device = latest_per_device.group_by(Measurement.device_id).subquery()
    devices_reporting = db.execute(select(func.count()).select_from(latest_per_device)).scalar_one()

    now = _utcnow()
    online_cutoff = now - timedelta(seconds=DELAYED_AFTER_SECONDS)
    astmt = select(func.count()).select_from(Device).where(Device.active.is_(True), Device.last_seen_at.is_not(None), Device.last_seen_at >= online_cutoff)
    astmt = _apply_device_filters(astmt, q=q, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses)
    devices_active_reporting = db.execute(astmt).scalar_one()
    return SummaryOut(
        measurements=total,
        devices_registered=devices_registered,
        devices_reporting=devices_reporting,
        devices_active_reporting=devices_active_reporting,
        total_cpu_package_energy_joules=energy_j,
        total_cpu_package_energy_kwh=energy_j / 3_600_000.0,
        total_estimated_operational_co2e_grams=co2_g,
        first_measurement_at=first_ts,
        latest_measurement_at=latest_ts,
        metric_note="Values represent CPU package energy measured via RAPL (Scaphandre). Not whole-system wall power.",
    )


@router.get("/measurements", response_model=MeasurementPage)
def list_measurements(
    device_id: Optional[str] = None,
    session_id: Optional[str] = None,
    qtext: Optional[str] = Query(default=None, alias="q"),
    department: list[str] = Query(default=[]),
    pc_group: list[str] = Query(default=[]),
    location: list[str] = Query(default=[]),
    status: list[str] = Query(default=[]),
    from_ts: Optional[datetime] = Query(default=None, alias="from"),
    to_ts: Optional[datetime] = Query(default=None, alias="to"),
    limit: int = Query(default=100, ge=1, le=500),
    before_timestamp: Optional[datetime] = None,
    before_id: Optional[int] = None,
    after_id: Optional[int] = Query(default=None, ge=0),
    _: None = Depends(require_admin),
    db: Session = Depends(get_db),
):
    qv, departments, pc_groups, locations, statuses, from_ts, to_ts = _filter_args(qtext, department, pc_group, location, status, from_ts, to_ts)
    device_ids = _resolve_filtered_device_ids(db, q=qv, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses)
    where = _measurement_where(q=qv, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses, device_ids=device_ids, device_id=device_id, session_id=session_id, from_ts=from_ts, to_ts=to_ts)
    stmt = select(Measurement)
    if where is not None:
        stmt = stmt.where(where)
    if before_timestamp is not None and before_id is not None:
        stmt = stmt.where(
            (Measurement.timestamp < before_timestamp)
            | ((Measurement.timestamp == before_timestamp) & (Measurement.id < before_id))
        )
    if after_id is not None:
        stmt = stmt.where(Measurement.id > after_id).order_by(Measurement.id.asc()).limit(limit)
    else:
        stmt = stmt.order_by(desc(Measurement.timestamp), desc(Measurement.id)).limit(limit)
    rows = db.execute(stmt).scalars().all()
    items = [MeasurementOut.model_validate(r) for r in rows]
    next_ts = items[-1].timestamp if after_id is None and len(items) == limit else None
    next_id = items[-1].id if after_id is None and len(items) == limit else None
    next_after_id = items[-1].id if after_id is not None and len(items) == limit else None
    return MeasurementPage(items=items, next_before_timestamp=next_ts, next_before_id=next_id, next_after_id=next_after_id)


def _measurement_where(*, q: Optional[str], departments: list[str], pc_groups: list[str], locations: list[str], statuses: list[str], device_ids: list[str] | None, device_id: Optional[str], session_id: Optional[str], from_ts: Optional[datetime], to_ts: Optional[datetime]):
    conds = _measurement_device_filters(q=q, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses, device_ids=device_ids)
    if device_id:
        conds.append(Measurement.device_id == device_id)
    if session_id:
        if session_id == "legacy":
            conds.append((Measurement.session_id == "") | (Measurement.session_id.is_(None)))
        else:
            conds.append(Measurement.session_id == session_id)
    if from_ts:
        conds.append(Measurement.timestamp >= from_ts)
    if to_ts:
        conds.append(Measurement.timestamp <= to_ts)
    return and_(*conds) if conds else None


@router.get("/measurements/timeseries", response_model=list[TimeseriesPoint])
def measurements_timeseries(
    device_id: Optional[str] = None,
    session_id: Optional[str] = None,
    q: Optional[str] = None,
    department: list[str] = Query(default=[]),
    pc_group: list[str] = Query(default=[]),
    location: list[str] = Query(default=[]),
    status: list[str] = Query(default=[]),
    from_ts: Optional[datetime] = Query(default=None, alias="from"),
    to_ts: Optional[datetime] = Query(default=None, alias="to"),
    bucket: str = Query(default="hour", pattern="^(minute|hour|day)$"),
    _: None = Depends(require_admin),
    db: Session = Depends(get_db),
):
    qv, departments, pc_groups, locations, statuses, from_ts, to_ts = _filter_args(q, department, pc_group, location, status, from_ts, to_ts)
    device_ids = _resolve_filtered_device_ids(db, q=qv, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses)
    where = _measurement_where(q=qv, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses, device_ids=device_ids, device_id=device_id, session_id=session_id, from_ts=from_ts, to_ts=to_ts)
    bucket_expr = func.date_trunc(bucket, Measurement.timestamp)
    stmt = (
        select(
            bucket_expr.label("bucket_start"),
            func.coalesce(func.sum(Measurement.energy_joules), 0.0).label("energy_j_sum"),
            func.coalesce(func.avg(Measurement.power_watts), 0.0).label("power_avg"),
            func.coalesce(func.sum(Measurement.carbon_emissions), 0.0).label("co2_kg_sum"),
            func.count(Measurement.id).label("sample_count"),
        )
        .group_by(bucket_expr)
        .order_by(bucket_expr.asc())
    )
    if where is not None:
        stmt = stmt.where(where)
    rows = db.execute(stmt).all()
    out: list[TimeseriesPoint] = []
    for r in rows:
        energy_j = float(r.energy_j_sum or 0.0)
        out.append(TimeseriesPoint(
            bucket_start=r.bucket_start,
            cpu_package_energy_joules_sum=energy_j,
            cpu_package_energy_kwh_sum=energy_j / 3_600_000.0,
            cpu_package_power_watts_avg=float(r.power_avg or 0.0),
            estimated_operational_co2e_grams_sum=float(r.co2_kg_sum or 0.0) * 1000.0,
            sample_count=int(r.sample_count or 0),
        ))
    return out


@router.get("/devices/{device_id}/range-summary", response_model=DeviceRangeSummary)
def device_range_summary(
    device_id: str,
    from_ts: datetime = Query(alias="from"),
    to_ts: datetime = Query(alias="to"),
    _: None = Depends(require_admin),
    db: Session = Depends(get_db),
):
    if from_ts >= to_ts:
        raise HTTPException(status_code=422, detail="from must be earlier than to")
    session_key = func.coalesce(func.nullif(Measurement.session_id, ""), "legacy")
    row = db.execute(
        select(
            func.count(Measurement.id).label("measurement_count"),
            func.count(func.distinct(session_key)).label("session_count"),
            func.coalesce(func.sum(Measurement.energy_joules), 0.0).label("energy_joules"),
            func.coalesce(func.sum(Measurement.carbon_emissions), 0.0).label("co2e_kg"),
            func.coalesce(func.sum(Measurement.interval_seconds), 0.0).label("interval_seconds"),
            func.coalesce(func.max(Measurement.power_watts), 0.0).label("peak_power_watts"),
        )
        .where(
            Measurement.device_id == device_id,
            Measurement.timestamp >= from_ts,
            Measurement.timestamp <= to_ts,
        )
    ).one()
    energy_joules = float(row.energy_joules or 0.0)
    interval_seconds = float(row.interval_seconds or 0.0)
    return DeviceRangeSummary(
        measurement_count=int(row.measurement_count or 0),
        session_count=int(row.session_count or 0),
        total_energy_joules=energy_joules,
        total_co2e_grams=float(row.co2e_kg or 0.0) * 1000.0,
        interval_seconds=interval_seconds,
        average_power_watts=energy_joules / interval_seconds if interval_seconds > 0 else 0.0,
        peak_power_watts=float(row.peak_power_watts or 0.0),
    )


def _session_meta(db: Session, device_id: str, session_ids: list[str]) -> dict[str, MonitoringSession]:
    if not session_ids:
        return {}
    rows = db.execute(select(MonitoringSession).where(MonitoringSession.device_id == device_id, MonitoringSession.session_id.in_(session_ids))).scalars().all()
    return {r.session_id: r for r in rows}


def _session_meta_map(db: Session, pairs: list[tuple[str, str]]) -> dict[tuple[str, str], MonitoringSession]:
    if not pairs:
        return {}
    by_device: dict[str, list[str]] = {}
    for device_id, session_id in pairs:
        by_device.setdefault(device_id, []).append(session_id)
    out: dict[tuple[str, str], MonitoringSession] = {}
    for device_id, session_ids in by_device.items():
        for sid, row in _session_meta(db, device_id, list(set(session_ids))).items():
            out[(device_id, sid)] = row
    return out


@router.get("/sessions", response_model=list[SessionOut])
def list_sessions(
    device_id: Optional[str] = None,
    qtext: Optional[str] = Query(default=None, alias="q"),
    department: list[str] = Query(default=[]),
    pc_group: list[str] = Query(default=[]),
    location: list[str] = Query(default=[]),
    status: list[str] = Query(default=[]),
    from_ts: Optional[datetime] = Query(default=None, alias="from"),
    to_ts: Optional[datetime] = Query(default=None, alias="to"),
    limit: int = Query(default=100, ge=1, le=500),
    _: None = Depends(require_admin),
    db: Session = Depends(get_db),
):
    qv, departments, pc_groups, locations, statuses, from_ts, to_ts = _filter_args(qtext, department, pc_group, location, status, from_ts, to_ts)
    device_ids = _resolve_filtered_device_ids(db, q=qv, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses)
    where = _measurement_where(q=qv, departments=departments, pc_groups=pc_groups, locations=locations, statuses=statuses, device_ids=device_ids, device_id=device_id, session_id=None, from_ts=from_ts, to_ts=to_ts)
    session_key = func.coalesce(func.nullif(Measurement.session_id, ""), "legacy").label("session_id")
    stmt = (
        select(
            session_key,
            Measurement.device_id.label("device_id"),
            func.max(Measurement.device_name).label("device_name"),
            func.min(Measurement.timestamp).label("started_at"),
            func.max(Measurement.timestamp).label("ended_at"),
            func.coalesce(func.sum(Measurement.interval_seconds), 0.0).label("duration_seconds"),
            func.count(Measurement.id).label("sample_count"),
            func.coalesce(func.sum(Measurement.energy_joules), 0.0).label("total_energy_joules"),
            func.coalesce(func.max(Measurement.power_watts), 0.0).label("peak_power_watts"),
            func.coalesce(func.sum(Measurement.carbon_emissions), 0.0).label("total_co2e_kg"),
        )
        .group_by(Measurement.device_id, session_key)
        .order_by(desc(func.max(Measurement.timestamp)))
        .limit(limit)
    )
    if where is not None:
        stmt = stmt.where(where)
    rows = db.execute(stmt).all()
    active_sessions = {current_device_id: active_session_id(db, current_device_id) for current_device_id in {r.device_id for r in rows}}
    meta = _session_meta_map(db, [(r.device_id, r.session_id) for r in rows])
    out: list[SessionOut] = []
    for r in rows:
        energy_j = float(r.total_energy_joules or 0.0)
        duration_seconds = float(r.duration_seconds or 0.0)
        m = meta.get((r.device_id, r.session_id))
        is_active = active_sessions.get(r.device_id) == r.session_id
        out.append(
            SessionOut(
                session_id=r.session_id,
                device_id=r.device_id,
                device_name=r.device_name or r.device_id,
                started_at=r.started_at,
                ended_at=r.ended_at,
                duration_seconds=duration_seconds,
                sample_count=int(r.sample_count or 0),
                total_energy_joules=energy_j,
                total_energy_kwh=energy_j / 3_600_000.0,
                avg_power_watts=energy_j / duration_seconds if duration_seconds > 0 else 0.0,
                peak_power_watts=float(r.peak_power_watts or 0.0),
                total_co2e_grams=float(r.total_co2e_kg or 0.0) * 1000.0,
                is_active=is_active,
                status=('ongoing' if is_active else (m.status if m else 'completed')),
                end_reason=(None if is_active else (m.end_reason if m else None)),
            )
        )
    return out


@router.get("/sessions/{device_id}/{session_id}", response_model=SessionDetailOut)
def session_detail(
    device_id: str,
    session_id: str,
    _: None = Depends(require_admin),
    db: Session = Depends(get_db),
):
    q = select(Measurement).where(Measurement.device_id == device_id)
    if session_id == "legacy":
        q = q.where((Measurement.session_id == "") | (Measurement.session_id.is_(None)))
    else:
        q = q.where(Measurement.session_id == session_id)
    rows = db.execute(q.order_by(desc(Measurement.timestamp), desc(Measurement.id))).scalars().all()
    if not rows:
        raise HTTPException(status_code=404, detail="Session not found")
    total_j = sum(r.energy_joules for r in rows)
    total_dur = sum(r.interval_seconds for r in rows)
    total_co2_g = sum(r.carbon_emissions for r in rows) * 1000.0
    avg_w = (total_j / total_dur) if total_dur > 0 else (sum(r.power_watts for r in rows) / len(rows))
    peak_w = max(r.power_watts for r in rows)
    newest = rows[0]
    oldest = rows[-1]
    meta = db.execute(select(MonitoringSession).where(MonitoringSession.device_id == device_id, MonitoringSession.session_id == session_id)).scalar_one_or_none()
    is_active = active_session_id(db, device_id) == session_id
    return SessionDetailOut(
        session_id=session_id,
        device_id=device_id,
        device_name=newest.device_name or device_id,
        started_at=oldest.timestamp,
        ended_at=newest.timestamp,
        duration_seconds=total_dur,
        sample_count=len(rows),
        total_energy_joules=total_j,
        total_energy_kwh=total_j / 3_600_000.0,
        avg_power_watts=avg_w,
        peak_power_watts=peak_w,
        total_co2e_grams=total_co2_g,
        is_active=is_active,
        status=('ongoing' if is_active else (meta.status if meta else 'completed')),
        end_reason=(None if is_active else (meta.end_reason if meta else None)),
        measurements=[MeasurementOut.model_validate(r) for r in rows],
    )
