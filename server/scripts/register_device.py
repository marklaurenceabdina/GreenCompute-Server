from app.config import Settings
import argparse
import json
import os
import secrets
import sys
from pathlib import Path
import urllib.request
import urllib.error

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))

parser = argparse.ArgumentParser()
parser.add_argument('--server', default='http://127.0.0.1:8000')
parser.add_argument('--admin-key', default=None)
parser.add_argument('--device-id', required=True)
parser.add_argument('--name', default='')
args = parser.parse_args()

settings = Settings(_env_file=SERVER_DIR / '.env')
admin_key = args.admin_key or os.environ.get(
    'GREENCOMPUTE_ADMIN_API_KEY') or settings.admin_api_key
if not admin_key or admin_key == 'change-me-admin-key':
    parser.error(
        'Set GREENCOMPUTE_ADMIN_API_KEY in server/.env or pass --admin-key.')

token = secrets.token_urlsafe(32)
body = json.dumps({
    'device_id': args.device_id,
    'device_name': args.name,
    'pc_group': '', 'department': '', 'location': '',
    'token': token, 'active': True
}).encode('utf-8')
req = urllib.request.Request(
    args.server + '/api/admin/devices', data=body, method='POST')
req.add_header('Content-Type', 'application/json')
req.add_header('X-API-Key', admin_key)
try:
    with urllib.request.urlopen(req) as response:
        device = json.loads(response.read().decode('utf-8'))
except urllib.error.HTTPError as error:
    detail = error.read().decode('utf-8', errors='replace')
    parser.exit(1, f'Registration failed (HTTP {error.code}): {detail}\n')
except urllib.error.URLError as error:
    parser.exit(1, f'Could not reach registration server: {error.reason}\n')

print(json.dumps({
    'device_id': device['device_id'],
    'device_name': device['device_name'],
    'active': device['active'],
    'token': token,
}, indent=2))
