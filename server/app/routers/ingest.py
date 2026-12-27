from datetime import timezone

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import select, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..event_hub import publish_measurements_updated

from ..db import SessionLocal
from ..models import Device, Measurement, MonitoringSession
from ..schemas import IngestRequest, IngestResponse

router = APIRouter(prefix="/api", tags=["ingest"])


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def require_device(db: Session, device_id: str, authorization: str | None) -> Device:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token")
    token = authorization.split(" ", 1)[1].strip()
    device = db.execute(select(Device).where(Device.device_id == device_id)).scalar_one_or_none()
    if device is None or not device.active or device.token != token:
        raise HTTPException(status_code=401, detail="Invalid device credentials")
    return device


@router.post("/ingest", response_model=IngestResponse)
def ingest(payload: IngestRequest, authorization: str | None = Header(default=None), db: Session = Depends(get_db)):
    device = require_device(db, payload.device_id, authorization)

    accepted: list[str] = []
    inserted = 0
    duplicates = 0
    inserted_record_ids: list[int] = []
    inserted_session_ids: set[str] = set()

    uuids = [r.record_uuid for r in payload.records if r.device_id == payload.device_id]
    existing = set()
    if uuids:
        rows = db.execute(
            select(Measurement.record_uuid).where(
                Measurement.device_id == payload.device_id,
                Measurement.record_uuid.in_(uuids),
            )
        ).all()
        existing = {r[0] for r in rows}

    for rec in payload.records:
        if rec.device_id != payload.device_id:
            raise HTTPException(status_code=400, detail="record device_id does not match payload device_id")
        if rec.record_uuid in existing:
            accepted.append(rec.record_uuid)
            duplicates += 1
            continue

        m = Measurement(
            device_id=rec.device_id,
            record_uuid=rec.record_uuid,
            session_id=rec.session_id or "",
            device_name=rec.device_name,
            pc_group=rec.pc_group,
            department=rec.department,
            location=rec.location,
            timestamp=rec.timestamp,
            energy_joules=rec.energy_joules,
            interval_seconds=rec.interval_seconds,
            energy_kwh=rec.energy_kwh,
            power_watts=rec.power_watts,
            carbon_emissions=rec.carbon_emissions,
            emission_factor=rec.emission_factor,
            sync_status="synchronized",
            record_kind="interval",
        )
        try:
            with db.begin_nested():
                db.add(m)
                db.flush()
            inserted += 1
            accepted.append(rec.record_uuid)
            existing.add(rec.record_uuid)
            inserted_record_ids.append(m.id)
            inserted_session_ids.add(rec.session_id or "legacy")
        except IntegrityError:
            # race/duplicate: acknowledge idempotently if row exists
            db.expunge(m)
            exists = db.execute(
                select(Measurement.record_uuid).where(
                    Measurement.device_id == rec.device_id,
                    Measurement.record_uuid == rec.record_uuid,
                )
            ).scalar_one_or_none()
            if exists:
                accepted.append(rec.record_uuid)
                duplicates += 1
                existing.add(rec.record_uuid)
            else:
                raise

    # Upsert session lifecycle records (optional; backward compatible).
    for sess in payload.sessions:
        row = db.execute(
            select(MonitoringSession).where(
                MonitoringSession.device_id == payload.device_id,
                MonitoringSession.session_id == sess.session_id,
            )
        ).scalar_one_or_none()
        incoming_updated = sess.updated_at or sess.ended_at or sess.started_at or sess.created_at
        if incoming_updated and incoming_updated.tzinfo is None:
            incoming_updated = incoming_updated.replace(tzinfo=timezone.utc)
        if row is None:
            row = MonitoringSession(
                device_id=payload.device_id,
                session_id=sess.session_id,
                status=sess.status,
                end_reason=sess.end_reason,
                started_at=sess.started_at,
                ended_at=sess.ended_at,
                created_at=sess.created_at,
                updated_at=incoming_updated,
            )
            db.add(row)
        else:
            existing_updated = row.updated_at
            if existing_updated is not None and existing_updated.tzinfo is None:
                existing_updated = existing_updated.replace(tzinfo=timezone.utc)
            if incoming_updated is None or existing_updated is None or incoming_updated >= existing_updated:
                row.status = sess.status
                row.end_reason = sess.end_reason
                if sess.started_at is not None:
                    row.started_at = sess.started_at
                if sess.ended_at is not None or sess.status in ("completed", "interrupted"):
                    row.ended_at = sess.ended_at
                if sess.created_at is not None and row.created_at is None:
                    row.created_at = sess.created_at
                row.updated_at = incoming_updated or existing_updated

    # Refresh device metadata from latest payload record (non-empty only; preserves existing values).
    # Guard with timestamp to avoid stale/out-of-order payloads overwriting newer metadata.
    if payload.records:
        latest = max(payload.records, key=lambda r: (r.timestamp, r.record_uuid))
        incoming_ts = latest.timestamp
        current_ts = device.metadata_updated_at
        if incoming_ts.tzinfo is None:
            incoming_ts = incoming_ts.replace(tzinfo=timezone.utc)
        if current_ts is not None and current_ts.tzinfo is None:
            current_ts = current_ts.replace(tzinfo=timezone.utc)
        if current_ts is None or incoming_ts >= current_ts:
            changed = False
            for field in ("device_name", "pc_group", "department", "location"):
                value = (getattr(latest, field) or "").strip()
                if value and getattr(device, field) != value:
                    setattr(device, field, value)
                    changed = True
            if changed or device.metadata_updated_at is None:
                device.metadata_updated_at = incoming_ts

    device.last_seen_at = db.execute(select(func.now())).scalar_one()
    db.commit()
    if inserted > 0:
        publish_measurements_updated({
            "device_id": payload.device_id,
            "inserted": inserted,
            "latest_record_id": max(inserted_record_ids),
            "session_ids": sorted(inserted_session_ids),
            "last_seen_at": device.last_seen_at.isoformat() if device.last_seen_at else None,
        })
    return IngestResponse(
        ok=True,
        accepted_record_uuids=accepted,
        received=len(payload.records),
        inserted=inserted,
        duplicates=duplicates,
    )
