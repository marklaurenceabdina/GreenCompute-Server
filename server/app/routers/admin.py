from datetime import datetime, timedelta, timezone
from typing import Optional

import asyncio
from queue import Empty

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import SessionLocal
from ..event_hub import subscribe, unsubscribe
from ..models import Device, Measurement
from ..schemas import (
    DeviceCreate, DeviceOut, MeasurementOut, MeasurementPage, SessionDetailOut, SessionOut, SummaryOut, TimeseriesPoint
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


OFFLINE_AFTER_SECONDS = 300


def device_status(last_seen: Optional[datetime], latest: Optional[datetime]) -> str:
    if latest is None and last_seen is None:
        return "registered"
    ref = last_seen or latest
    if ref is None:
        return "registered"
    if ref.tzinfo is None:
        ref = ref.replace(tzinfo=timezone.utc)
    age = (datetime.now(timezone.utc) - ref).total_seconds()
    return "reporting" if age <= OFFLINE_AFTER_SECONDS else "offline"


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


@router.get("/devices", response_model=list[DeviceOut])
def list_devices(_: None = Depends(require_admin), db: Session = Depends(get_db)):
    latest_sq = (
        select(Measurement.device_id.label("device_id"), func.max(Measurement.timestamp).label("latest_measurement_at"))
        .group_by(Measurement.device_id)
        .subquery()
    )
    rows = db.execute(
        select(Device, latest_sq.c.latest_measurement_at)
        .outerjoin(latest_sq, latest_sq.c.device_id == Device.device_id)
        .order_by(Device.device_name.asc(), Device.device_id.asc())
    ).all()
    out = []
    for d, latest in rows:
        out.append(DeviceOut(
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
        ))
    return out


@router.get("/measurements/summary", response_model=SummaryOut)
def summary(_: None = Depends(require_admin), db: Session = Depends(get_db)):
    total = db.execute(select(func.count(Measurement.id))).scalar_one()
    devices_registered = db.execute(select(func.count(Device.id))).scalar_one()
    cutoff = datetime.now(timezone.utc) - timedelta(seconds=OFFLINE_AFTER_SECONDS)
    device_rows = db.execute(select(Device.active, Device.last_seen_at)).all()
    devices_reporting = 0
    devices_active_reporting = 0
    for active, last_seen in device_rows:
        if last_seen is None:
            continue
        ref = last_seen if last_seen.tzinfo is not None else last_seen.replace(tzinfo=timezone.utc)
        if ref >= cutoff:
            devices_reporting += 1
            if active:
                devices_active_reporting += 1
    energy_j = float(db.execute(select(func.coalesce(func.sum(Measurement.energy_joules), 0.0))).scalar_one() or 0.0)
    co2_g = float(db.execute(select(func.coalesce(func.sum(Measurement.carbon_emissions), 0.0))).scalar_one() or 0.0) * 1000.0
    first_ts = db.execute(select(func.min(Measurement.timestamp))).scalar_one()
    latest_ts = db.execute(select(func.max(Measurement.timestamp))).scalar_one()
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
    from_ts: Optional[datetime] = Query(default=None, alias="from"),
    to_ts: Optional[datetime] = Query(default=None, alias="to"),
    limit: int = Query(default=100, ge=1, le=500),
    before_timestamp: Optional[datetime] = None,
    before_id: Optional[int] = None,
    _: None = Depends(require_admin),
    db: Session = Depends(get_db),
):
    q = select(Measurement)
    if device_id:
        q = q.where(Measurement.device_id == device_id)
    if session_id:
        q = q.where(Measurement.session_id == session_id)
    if from_ts:
        q = q.where(Measurement.timestamp >= from_ts)
    if to_ts:
        q = q.where(Measurement.timestamp <= to_ts)
    if before_timestamp is not None and before_id is not None:
        q = q.where(
            (Measurement.timestamp < before_timestamp)
            | ((Measurement.timestamp == before_timestamp) & (Measurement.id < before_id))
        )
    q = q.order_by(desc(Measurement.timestamp), desc(Measurement.id)).limit(limit)
    rows = db.execute(q).scalars().all()
    items = [MeasurementOut.model_validate(r) for r in rows]
    next_ts = items[-1].timestamp if len(items) == limit else None
    next_id = items[-1].id if len(items) == limit else None
    return MeasurementPage(items=items, next_before_timestamp=next_ts, next_before_id=next_id)


@router.get("/measurements/timeseries", response_model=list[TimeseriesPoint])
def measurements_timeseries(
    device_id: Optional[str] = None,
    session_id: Optional[str] = None,
    from_ts: Optional[datetime] = Query(default=None, alias="from"),
    to_ts: Optional[datetime] = Query(default=None, alias="to"),
    bucket: str = Query(default="hour", pattern="^(minute|hour|day)$"),
    _: None = Depends(require_admin),
    db: Session = Depends(get_db),
):
    bucket_expr = func.date_trunc(bucket, Measurement.timestamp)
    q = (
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
    if device_id:
        q = q.where(Measurement.device_id == device_id)
    if session_id:
        q = q.where(Measurement.session_id == session_id)
    if from_ts:
        q = q.where(Measurement.timestamp >= from_ts)
    if to_ts:
        q = q.where(Measurement.timestamp <= to_ts)
    rows = db.execute(q).all()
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


@router.get("/sessions", response_model=list[SessionOut])
def list_sessions(
    device_id: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    _: None = Depends(require_admin),
    db: Session = Depends(get_db),
):
    session_key = func.coalesce(func.nullif(Measurement.session_id, ""), "legacy").label("session_id")
    q = (
        select(
            session_key,
            Measurement.device_id.label("device_id"),
            func.max(Measurement.device_name).label("device_name"),
            func.min(Measurement.timestamp).label("started_at"),
            func.max(Measurement.timestamp).label("ended_at"),
            func.coalesce(func.sum(Measurement.interval_seconds), 0.0).label("duration_seconds"),
            func.count(Measurement.id).label("sample_count"),
            func.coalesce(func.sum(Measurement.energy_joules), 0.0).label("total_energy_joules"),
            func.coalesce(func.avg(Measurement.power_watts), 0.0).label("avg_power_watts"),
            func.coalesce(func.max(Measurement.power_watts), 0.0).label("peak_power_watts"),
            func.coalesce(func.sum(Measurement.carbon_emissions), 0.0).label("total_co2e_kg"),
        )
        .group_by(Measurement.device_id, session_key)
        .order_by(desc(func.max(Measurement.timestamp)))
        .limit(limit)
    )
    if device_id:
        q = q.where(Measurement.device_id == device_id)
    rows = db.execute(q).all()
    out: list[SessionOut] = []
    for r in rows:
        energy_j = float(r.total_energy_joules or 0.0)
        out.append(
            SessionOut(
                session_id=r.session_id,
                device_id=r.device_id,
                device_name=r.device_name or r.device_id,
                started_at=r.started_at,
                ended_at=r.ended_at,
                duration_seconds=float(r.duration_seconds or 0.0),
                sample_count=int(r.sample_count or 0),
                total_energy_joules=energy_j,
                total_energy_kwh=energy_j / 3_600_000.0,
                avg_power_watts=float(r.avg_power_watts or 0.0),
                peak_power_watts=float(r.peak_power_watts or 0.0),
                total_co2e_grams=float(r.total_co2e_kg or 0.0) * 1000.0,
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
    rows = db.execute(q.order_by(Measurement.timestamp.asc(), Measurement.id.asc())).scalars().all()
    if not rows:
        raise HTTPException(status_code=404, detail="Session not found")
    total_j = sum(r.energy_joules for r in rows)
    total_dur = sum(r.interval_seconds for r in rows)
    total_co2_g = sum(r.carbon_emissions for r in rows) * 1000.0
    avg_w = (total_j / total_dur) if total_dur > 0 else (sum(r.power_watts for r in rows) / len(rows))
    peak_w = max(r.power_watts for r in rows)
    return SessionDetailOut(
        session_id=session_id,
        device_id=device_id,
        device_name=rows[-1].device_name or device_id,
        started_at=rows[0].timestamp,
        ended_at=rows[-1].timestamp,
        duration_seconds=total_dur,
        sample_count=len(rows),
        total_energy_joules=total_j,
        total_energy_kwh=total_j / 3_600_000.0,
        avg_power_watts=avg_w,
        peak_power_watts=peak_w,
        total_co2e_grams=total_co2_g,
        measurements=[MeasurementOut.model_validate(r) for r in rows],
    )
