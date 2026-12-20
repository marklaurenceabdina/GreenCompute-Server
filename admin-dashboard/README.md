# GreenCompute Admin Dashboard (Phase 8)

Separate React + TypeScript dashboard for centralized GreenCompute data (FastAPI + PostgreSQL).

## Setup
```powershell
cd admin-dashboard
npm install
Copy-Item .env.example .env
# set VITE_API_BASE_URL to your FastAPI server
npm run dev
```

## Auth
- Uses admin `X-API-Key` (stored in sessionStorage only).
- Read-only. No device tokens. Never logs key.
- Metrics shown as **CPU package energy (RAPL)**, not whole-system wall power.
