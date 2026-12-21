"""Isolated iteration-two fixtures; real public APIs and exact-ID cleanup only."""
import json
import sys
import uuid
from pathlib import Path
from preview_support import BASE_URL, load, client, ticket

CONTEXT = Path('/tmp/cais_retest_context.json')

def prepare():
    users = load()
    admin = client(users['admin'])
    member = client(users['member'])
    me = admin.get(BASE_URL+'/api/me', timeout=60).json()
    tenant = me['tenant']
    today = admin.get(BASE_URL+'/api/dashboard', timeout=60).json()['today']
    prefix = 'TEST_Retest_'+uuid.uuid4().hex[:8]
    body = dict(title=prefix, status_id=next(s['id'] for s in tenant['statuses'] if not s['closed']),
                priority_id=tenant['priorities'][0]['id'], due_date=today,
                delivery_required=True, delivery_completed=False, delivery_address='TEST_Rua 22',
                items=[], notes='TEST_original', reference=prefix)
    ctx = dict(base_url=BASE_URL, prefix=prefix, today=today, body=body, orders={},
               tenant_id=tenant['id'], users={k:v['id'] for k,v in users.items()},
               alternate_status=next(s['id'] for s in tenant['statuses'] if s['id'] != body['status_id']))
    for name in ['pending', 'completed', 'member', 'legacy']:
        r = (member if name=='member' else admin).post(BASE_URL+'/api/orders',
              json={**body, 'title':prefix+'_'+name, 'delivery_completed':name=='completed'}, timeout=60)
        assert r.status_code==201, (name,r.status_code)
        ctx['orders'][name]=r.json()
        CONTEXT.write_text(json.dumps(ctx))
    # Only our freshly created record is converted to the pre-delivery schema.
    from dotenv import dotenv_values
    from pymongo import MongoClient
    config=dotenv_values('/app/backend/.env')
    db=MongoClient(config['MONGO_URL'])[config['DB_NAME']]
    result=db.orders.update_one({'id':ctx['orders']['legacy']['id'],'tenant_id':ctx['tenant_id']},
        {'$unset':{k:'' for k in ['delivery_required','delivery_completed','delivery_address','delivered_at']}})
    assert result.matched_count==1
    ticket('admin'); ticket('member')
    print('Four isolated fixtures and fresh sign-in tickets prepared; no secrets logged.')

def cleanup():
    ctx=json.loads(CONTEXT.read_text()); admin=client(load()['admin'])
    for o in ctx['orders'].values():
        r=admin.delete(BASE_URL+'/api/orders/'+o['id'],timeout=60)
        assert r.status_code==200 and r.json()['ok'] is True
        assert admin.get(BASE_URL+'/api/orders/'+o['id'],timeout=60).status_code==404
    print('All four exact fixture IDs deleted and GET404 verified.')

if __name__=='__main__':
    cleanup() if sys.argv[-1]=='cleanup' else prepare()