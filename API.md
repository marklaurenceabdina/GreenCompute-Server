# GreenCompute Sync API

Base URL is configured in the desktop app under **Settings → Cloud synchronization** (default `http://127.0.0.1:8000`). It must be an `http(s)` URL with no credentials, path, query, or fragment. Endpoints are intentionally unversioned so existing installed clients keep working.

## Desktop client endpoints

### `GET /api/health`
Connection check (`src-tauri/src/lib.rs`). No auth.

Response `200`:
```json
{"ok": true, "service": "greencompute-central"}
```

### `POST /api/ingest`
Measurement and session sync (`src-tauri/src/sync.rs`). Requires `Authorization: Bearer <device_token>` from a registered device (`POST /api/admin/devices` with `X-API-Key`; caller supplies `token`). Returns `401` for missing/invalid credentials.

Request body:
```json
{
  "device_id": "string (1..128)",
  "records": [
    {
      "record_id": 123,
      "record_uuid": "string (1..64)",
      "session_id": "string (default \"\")",
      "device_id": "must match payload device_id",
      "device_name": "string",
      "pc_group": "string",
      "department": "string",
      "location": "string",
      "timestamp": "ISO-8601 with timezone",
      "energy_joules": 0,
      "interval_seconds": 1,
      "energy_kwh": 0,
      "power_watts": 0,
      "carbon_emissions": 0,
      "emission_factor": 0,
      "sync_status": "optional"
    }
  ],
  "sessions": [
    {
      "session_id": "string (1..64)",
      "status": "ongoing | completed | interrupted",
      "end_reason": "optional string",
      "started_at": "ISO-8601 with timezone or null",
      "ended_at": "ISO-8601 with timezone or null",
      "created_at": "ISO-8601 with timezone or null",
      "updated_at": "ISO-8601 with timezone or null"
    }
  ]
}
```
`records` and `sessions` may be empty; `sessions` is optional and backward-compatible. `energy_kwh`, `power_watts`, and `carbon_emissions` are validated against `energy_joules`, `interval_seconds`, and `emission_factor`.

Response `200`:
```json
{"ok": true, "accepted_record_uuids": ["..."], "received": 0, "inserted": 0, "duplicates": 0}
```
Ingest is idempotent by `UNIQUE(device_id, record_uuid)`: duplicate UUIDs are acknowledged in `accepted_record_uuids` without inserting again. The desktop client also accepts the legacy `accepted` alias.

## Admin dashboard endpoints
All `/api/admin/*` routes require `X-API-Key: <GREENCOMPUTE_ADMIN_API_KEY>`; the dashboard stores this in `sessionStorage` only.

- `GET /api/admin/events` — SSE watermarks for incremental dashboard updates.
- `POST /api/admin/devices` — register a device with a caller-supplied `token`.
- `GET /api/admin/devices`, `GET /api/admin/devices/options`, `GET /api/admin/devices/query`, `GET /api/admin/devices/{device_id}/range-summary`.
- `GET /api/admin/measurements/summary`, `GET /api/admin/measurements`, `GET /api/admin/measurements/timeseries`.
- `GET /api/admin/sessions`, `GET /api/admin/sessions/{device_id}/{session_id}`.

The built dashboard is served same-origin from `GREENCOMPUTE_ADMIN_DIST` (default `admin-dashboard/dist`) and uses relative API paths when `VITE_API_BASE_URL=""`.
