from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from sqlalchemy import inspect, text

from .config import settings
from .db import Base, engine
from .routers import ingest, admin

Base.metadata.create_all(bind=engine)


def _ensure_session_id_column() -> None:
    insp = inspect(engine)
    if "measurements" not in insp.get_table_names():
        return
    cols = {c["name"] for c in insp.get_columns("measurements")}
    if "session_id" not in cols:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE measurements ADD COLUMN session_id VARCHAR(64) NOT NULL DEFAULT ''"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_measurements_session_id ON measurements (session_id)"))


def _ensure_device_metadata_updated_at_column() -> None:
    insp = inspect(engine)
    if "devices" not in insp.get_table_names():
        return
    cols = {c["name"] for c in insp.get_columns("devices")}
    if "metadata_updated_at" not in cols:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE devices ADD COLUMN metadata_updated_at TIMESTAMPTZ"))


_ensure_session_id_column()
_ensure_device_metadata_updated_at_column()

app = FastAPI(title="GreenCompute Central Server", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "OPTIONS"],
    allow_headers=["Content-Type", "X-API-Key", "Authorization"],
)
app.include_router(ingest.router)
app.include_router(admin.router)


@app.get("/api/health")
def health():
    return {"ok": True, "service": "greencompute-central"}


ADMIN_DIST = Path(__file__).resolve().parents[2] / "admin-dashboard" / "dist"
if ADMIN_DIST.is_dir():
    assets = ADMIN_DIST / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="admin-assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def admin_spa(full_path: str):
        if full_path.startswith("api"):
            raise HTTPException(status_code=404, detail="Not Found")
        target = (ADMIN_DIST / full_path).resolve()
        if full_path and target.is_file() and ADMIN_DIST in target.parents:
            return FileResponse(target)
        index = ADMIN_DIST / "index.html"
        if index.is_file():
            return FileResponse(index)
        return {"detail": "Admin dashboard not built"}
