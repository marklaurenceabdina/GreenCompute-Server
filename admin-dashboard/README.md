# GreenCompute Admin Dashboard

React + TypeScript dashboard for centralized GreenCompute data (FastAPI + PostgreSQL). Lives alongside `../server` in this repo.

## Setup
From the repo root:
```powershell
cd admin-dashboard
npm install
Copy-Item .env.example .env
npm run dev
```
`VITE_API_BASE_URL` defaults to `http://127.0.0.1:8000` for dev. For production, build with `$env:VITE_API_BASE_URL=""` so `../server` serves it same-origin from `admin-dashboard/dist` (configurable via `GREENCOMPUTE_ADMIN_DIST`):
```powershell
$env:VITE_API_BASE_URL=""
npm run build
```

## Auth
- Uses admin `X-API-Key` (stored in sessionStorage only).
- Read-only. No device tokens. Never logs key.
- Metrics shown as **CPU package energy (RAPL)**, not whole-system wall power.
