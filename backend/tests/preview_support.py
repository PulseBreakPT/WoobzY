"""Real Clerk preview helpers; credentials are documented, secrets never logged."""
import json
import os
from pathlib import Path
import requests

ROOT = Path('/app')
BASE_URL = dict(line.split('=', 1) for line in (ROOT/'frontend/.env').read_text().splitlines() if '=' in line)['REACT_APP_BACKEND_URL'].rstrip('/')
STATE = Path('/tmp/cais_test_state.json')

def secret():
    if os.environ.get('CLERK_SECRET_KEY'):
        return os.environ['CLERK_SECRET_KEY']
    for path in ['/app/backend/.env', '/app/.env']:
        if Path(path).exists():
            for line in Path(path).read_text().splitlines():
                if line.startswith('CLERK_SECRET_KEY='):
                    return line.split('=',1)[1].strip().strip('"')
    raise RuntimeError('Clerk development key unavailable')

def clerk(path, body):
    key = secret()
    assert key.startswith('sk_test_'), 'Development instance required'
    r = requests.post('https://api.clerk.com/v1'+path, json=body, headers={'Authorization':'Bearer '+key,'User-Agent':'emergent-test'}, timeout=60)
    if not r.ok:
        raise RuntimeError(f'Clerk {path}: HTTP {r.status_code}')
    return r.json()

def load():
    return json.loads(STATE.read_text())

def token(user):
    session = clerk('/sessions', {'user_id':user['id']})
    return clerk('/sessions/'+session['id']+'/tokens', {'expires_in_seconds':600})['jwt']

def client(user):
    s=requests.Session()
    s.headers['Authorization']='Bearer '+token(user)
    return s

def ticket(role='admin'):
    value=clerk('/sign_in_tokens', {'user_id':load()[role]['id'],'expires_in_seconds':600})['token']
    Path('/tmp/clerk_ticket_'+role).write_text(value)
    os.chmod('/tmp/clerk_ticket_'+role,0o600)

if __name__ == '__main__':
    if not STATE.exists():
        data={}
        for role in ['admin','member','other']:
            email=f'test_cais_20261220_{role}+clerk_test@example.com'
            password='TEST_Cais-preview-2026!'
            u=clerk('/users',{'email_address':[email],'password':password,'skip_password_checks':True,'first_name':'TEST_'+role})
            data[role]={'id':u['id'],'email':email,'password':password}
            with (ROOT/'memory/test_credentials.md').open('a') as f:
                f.write(f'\n- Dedicated preview {role}: email `{email}`, password `{password}`, Clerk ID `{u["id"]}`. Role: {role if role != "other" else "other tenant admin"}; browser session: fresh ticket per call.\n')
            STATE.write_text(json.dumps(data))
            os.chmod(STATE,0o600)
    ticket()
    print('Dedicated users recorded; admin ticket saved without logging.')