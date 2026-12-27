from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .config import settings
from .migrations import upgrade_db
from .routers import ingest, admin

upgrade_db()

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


DEFAULT_ADMIN_DIST = Path(__file__).resolve().parents[2] / "admin-dashboard" / "dist"
ADMIN_DIST = Path(settings.admin_dist).expanduser().resolve() if settings.admin_dist else DEFAULT_ADMIN_DIST.resolve()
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
