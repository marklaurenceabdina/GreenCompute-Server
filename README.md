# GreenCompute Server & Admin Dashboard

FastAPI + PostgreSQL ingestion server and React admin dashboard. Separate from the GreenCompute desktop client.

## Layout
- `server/` — FastAPI app, Alembic migrations, device registration script, `.env.example`, `requirements.txt`.
- `admin-dashboard/` — React + TypeScript dashboard; `npm run build` writes `admin-dashboard/dist`.

## Quick start
```powershell
cd server
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
# edit .env (GREENCOMPUTE_DATABASE_URL, GREENCOMPUTE_ADMIN_API_KEY)

cd ..\admin-dashboard
npm install
$env:VITE_API_BASE_URL = ""
npm run build

cd ..\server
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```
Open `http://127.0.0.1:8000/` and paste `GREENCOMPUTE_ADMIN_API_KEY` when prompted.

`ADMIN_DIST` (env `GREENCOMPUTE_ADMIN_DIST`) controls which built dashboard directory the server serves same-origin. It defaults to `<repo>/admin-dashboard/dist`; set it to an absolute path or a path relative to the server working directory to override. If the directory does not exist, only the API is served.

## Connecting the desktop app
In the desktop app's **Settings → Cloud synchronization**, set **Server base URL** to this server's base URL (default `http://127.0.0.1:8000`), enter the registered device token, and enable synchronization. Desktop sync uses `GET /api/health` and `POST /api/ingest`; see [API.md](API.md). No version prefix is used so installed clients remain compatible.

For local dashboard development (`npm run dev` on port 5173), set `VITE_API_BASE_URL=http://127.0.0.1:8000` in `admin-dashboard/.env` and keep `GREENCOMPUTE_CORS_ORIGINS` including `http://127.0.0.1:5173`.

## History extraction
This repo was split from the GreenCompute desktop repo with:
```powershell
git clone <desktop-repo> GreenCompute-Server
python -m git_filter_repo --path server --path admin-dashboard --prune-empty=always --replace-refs delete-no-add --force
```
