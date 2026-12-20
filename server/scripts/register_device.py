import argparse
import json
import os
import urllib.request

parser = argparse.ArgumentParser()
parser.add_argument('--server', default='http://127.0.0.1:8000')
parser.add_argument('--admin-key', default=os.environ.get('GREENCOMPUTE_ADMIN_API_KEY','change-me-admin-key'))
parser.add_argument('--device-id', required=True)
parser.add_argument('--token', required=True)
parser.add_argument('--name', default='')
args = parser.parse_args()

body = json.dumps({
    'device_id': args.device_id,
    'device_name': args.name,
    'pc_group': '', 'department': '', 'location': '',
    'token': args.token, 'active': True
}).encode('utf-8')
req = urllib.request.Request(args.server + '/api/admin/devices', data=body, method='POST')
req.add_header('Content-Type','application/json')
req.add_header('X-API-Key', args.admin_key)
print(urllib.request.urlopen(req).read().decode('utf-8'))
