# GreenCompute Central Server

FastAPI + PostgreSQL ingestion server for GreenCompute clients. Also serves the built admin dashboard (same-origin) from `GREENCOMPUTE_ADMIN_DIST` (default `../admin-dashboard/dist`). See the repo root [README](../README.md) and [API.md](../API.md).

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
- `GREENCOMPUTE_ADMIN_DIST` - built dashboard directory to serve same-origin; defaults to `<repo>/admin-dashboard/dist` (relative to `server/app/main.py`).

## API
See [API.md](../API.md) for the desktop sync contract and admin endpoints. Desktop app Settings → "Server base URL" points here (default `http://127.0.0.1:8000`).

## Production (recommended single-host)
From the repo root:
```powershell
cd admin-dashboard
npm install
$env:VITE_API_BASE_URL=""
npm run build
cd ..\server
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```
Open `http://<server-ip>:8000/` from trusted LAN PCs and enter `GREENCOMPUTE_ADMIN_API_KEY`. Point desktop clients' **Settings → Cloud synchronization → Server base URL** at `http://<server-ip>:8000`. Allow only port 8000 on trusted subnet; keep PostgreSQL private.

## Data contract
- `timestamp` = client measurement time; `received_at` = server receipt time.
- `energy_joules` = CPU package energy interval (RAPL), not whole-system wall power.
