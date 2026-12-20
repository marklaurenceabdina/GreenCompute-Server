from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import select, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import SessionLocal
from ..models import Device, Measurement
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
        except IntegrityError:
            # race/duplicate: acknowledge idempotently if row exists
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

    # Refresh device metadata from latest payload record (non-empty only; preserves existing values).
    if payload.records:
        latest = max(payload.records, key=lambda r: (r.timestamp, r.record_uuid))
        for field in ("device_name", "pc_group", "department", "location"):
            value = (getattr(latest, field) or "").strip()
            if value:
                setattr(device, field, value)

    device.last_seen_at = db.execute(select(func.now())).scalar_one()
    db.commit()
    return IngestResponse(
        ok=True,
        accepted_record_uuids=accepted,
        received=len(payload.records),
        inserted=inserted,
        duplicates=duplicates,
    )
