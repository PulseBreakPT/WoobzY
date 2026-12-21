"""Focused regression of pending filters and quick-status delivery compatibility."""
import json
from pathlib import Path
import pytest
from preview_support import BASE_URL, client, load

@pytest.fixture(scope='module')
def env():
    return json.loads(Path('/tmp/cais_retest_context.json').read_text()), client(load()['admin'])

def test_pending_date_filter_excludes_completed(env):
    ctx,s=env
    r=s.get(BASE_URL+'/api/orders',params={'period':'pending','due_from':ctx['today'],'due_to':ctx['today'],'q':ctx['prefix']},timeout=60)
    assert r.status_code==200
    ids={o['id'] for o in r.json()['items']}
    assert ctx['orders']['pending']['id'] in ids
    assert ctx['orders']['completed']['id'] not in ids
    assert all(not o['is_closed'] and not o.get('delivery_completed') for o in r.json()['items'])

@pytest.mark.parametrize('name',['completed','legacy'])
def test_quick_status_preserves_delivery_and_legacy_defaults(env,name):
    ctx,s=env; path=BASE_URL+'/api/orders/'+ctx['orders'][name]['id']
    before=s.get(path,timeout=60).json()['order']
    r=s.post(path+'/status',json={'status_id':ctx['alternate_status']},timeout=60)
    assert r.status_code==200, (r.status_code,r.text)
    after=s.get(path,timeout=60).json()['order']
    assert after['status_id']==ctx['alternate_status']
    for key,default in [('delivery_required',None),('delivery_completed',False),('delivery_address',''),('delivered_at',None)]:
        assert after[key]==before.get(key,default), key
    # Restore only the test fixture status so the subsequent dashboard uses both open orders.
    restored=s.post(path+'/status',json={'status_id':before['status_id']},timeout=60)
    assert restored.status_code==200 and restored.json()['status_id']==before['status_id']