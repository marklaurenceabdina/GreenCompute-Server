# GreenCompute Central Server (Phase 7/8)

FastAPI + PostgreSQL ingestion server for GreenCompute clients. Also serves the built admin dashboard (same-origin) when `admin-dashboard/dist` exists.

## Setup
```powershell
cd server
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
# edit .env (DATABASE_URL, ADMIN_API_KEY, CORS)
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Database schema is managed by Alembic and upgraded automatically when the app starts. For an explicit upgrade:
```powershell
cd server
.\.venv\Scripts\python.exe -m alembic upgrade head
```

## Env
- `GREENCOMPUTE_DATABASE_URL` - PostgreSQL DSN (do not expose DB port to LAN)
- `GREENCOMPUTE_ADMIN_API_KEY` - strong random key (admin only)
- `GREENCOMPUTE_CORS_ORIGINS` - dev/separate-frontend origins (comma-separated). Not needed for same-origin production.

## API
- `GET /api/health`
- `POST /api/ingest` (device bearer token) — idempotent by `UNIQUE(device_id,record_uuid)`, returns `accepted_record_uuids`.
- Admin (`X-API-Key`, read-only): `GET/POST /api/admin/devices`, `GET /api/admin/devices/{device_id}/range-summary?from=…&to=…`, `GET /api/admin/measurements/summary`, `GET /api/admin/measurements` (date filters; newest-first cursor `before_timestamp`+`before_id`; ascending live cursor `after_id`), `GET /api/admin/measurements/timeseries?bucket=minute|hour|day`, and `GET /api/admin/sessions` (optional device and date filters). `GET /api/admin/events` streams coalesced device-scoped measurement watermarks for incremental clients.

## Production (recommended single-host)
```powershell
cd ..\admin-dashboard
npm install
$env:VITE_API_BASE_URL=""   # same-origin
npm run build
cd ..\server
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```
Open `http://<server-ip>:8000/` from trusted LAN PCs. Allow only port 8000 on trusted subnet; keep PostgreSQL private.

## Data contract
- `timestamp` = client measurement time; `received_at` = server receipt time.
- `energy_joules` = CPU package energy interval (RAPL), not whole-system wall power.
