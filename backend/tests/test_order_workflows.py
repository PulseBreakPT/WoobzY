"""Real public-URL regression: orders, delivery, codes, catalog, insights and tenant authorization."""
import copy
import uuid
import json
from pathlib import Path
import requests
import pytest
from preview_support import BASE_URL, load, client

@pytest.fixture(scope='module')
def env():
    users=load()
    sessions={role:client(user) for role,user in users.items()}
    created=[]
    def call(role,method,path,**kw):
        return sessions[role].request(method,BASE_URL+'/api'+path,timeout=60,**kw)
    def create(role,kind,body):
        r=call(role,'POST','/'+kind,json=body)
        assert r.status_code==201, (kind,r.status_code,r.text)
        data=r.json(); created.append((role,kind,data['id']))
        Path('/tmp/cais_api_created.json').write_text(json.dumps(created))
        return data
    me=call('admin','GET','/me').json()
    assert me['role']=='admin'
    prefix='TEST_'+uuid.uuid4().hex[:10]
    supplier1=create('admin','suppliers',{'name':prefix+'_supplier1'})
    supplier2=create('admin','suppliers',{'name':prefix+'_supplier2'})
    foreign=create('other','suppliers',{'name':prefix+'_foreign_supplier'})
    customer=create('admin','customers',{'name':prefix+'_customer','address':'TEST_Rua 1'})
    product=create('admin','products',{'name':prefix+'_product','sku':'001'+prefix,'ean13':'4006381333931','supplier_id':supplier1['id'],'price':12.34})
    foreign_product=create('other','products',{'name':prefix+'_foreign_product','sku':prefix+'_FOREIGN','price':10})
    tenant=me['tenant']
    body={'title':prefix+'_order','customer_id':customer['id'],'reference':prefix,'status_id':next(x['id'] for x in tenant['statuses'] if not x['closed']),
          'priority_id':tenant['priorities'][0]['id'],'assignee_id':users['admin']['id'],'delivery_required':True,'delivery_completed':False,
          'delivery_address':'TEST_Rua 1','notes':'TEST_Notes','due_date':'2026-01-01',
          'items':[{'product_id':product['id'],'name':product['name'],'sku':product['sku'],'ean13':product['ean13'],'qty':2,'unit_price':12.34,'supplier_id':supplier1['id']},
                   {'name':prefix+'_manual','sku':'000001','ean13':'5601234567892','qty':3,'unit_price':0.10,'supplier_id':supplier2['id']}]}
    order=create('admin','orders',body)
    ctx=dict(call=call,create=create,users=users,me=me,prefix=prefix,body=body,order=order,product=product,suppliers=[supplier1,supplier2],foreign=foreign,foreign_product=foreign_product)
    yield ctx
    for role,kind,rid in sorted(created,key=lambda x:0 if x[1]=='orders' else 1 if x[1]=='products' else 2):
        cleanup_role='admin' if role=='member' else role
        r=call(cleanup_role,'DELETE','/'+kind+'/'+rid)
        assert r.status_code==200,(kind,r.status_code,r.text)
        if kind=='orders':
            assert call(cleanup_role,'GET','/orders/'+rid).status_code==404
        else:
            assert rid not in [x['id'] for x in call(role,'GET','/'+kind+'?limit=500').json()['items']]

def test_health_and_unauthenticated():
    assert requests.get(BASE_URL+'/api/health',timeout=60).json()=={'status':'ok'}
    r=requests.get(BASE_URL+'/api/orders',timeout=60)
    assert r.status_code==401 and r.json().get('detail')

def test_order_create_get_totals_and_fields(env):
    o=env['call']('admin','GET','/orders/'+env['order']['id']).json()['order']
    assert o['total']==24.98
    assert [i['supplier_id'] for i in o['items']]==[s['id'] for s in env['suppliers']]
    assert o['items'][1]['sku']=='000001' and o['items'][0]['ean13']=='4006381333931'
    assert o['delivery_required'] is True and o['delivery_completed'] is False and o['notes']=='TEST_Notes'

def test_validate_items_valid_invalid_and_direct_api(env):
    call=env['call']; items=copy.deepcopy(env['body']['items'])
    assert call('admin','POST','/order-assistance/validate-items',json={'items':items}).json()=={'valid':True}
    items[0]['ean13']='4006381333932'
    r=call('admin','POST','/order-assistance/validate-items',json={'items':items})
    assert r.status_code==422 and r.json()['detail']
    r=call('admin','POST','/orders',json={**env['body'],'items':items})
    assert r.status_code==422 and r.json()['detail']

def test_product_exact_lookup_unknown_and_tenant_scope(env):
    call=env['call']; product=env['product']
    r=call('admin','GET','/product-lookup',params={'sku':product['sku']})
    assert r.status_code==200 and r.json()['matches']==[{k:product.get(k) for k in ['id','name','sku','ean13','supplier_id','price']}]
    assert call('admin','GET','/product-lookup',params={'sku':product['sku']+'x'}).json()['matches']==[]
    assert call('other','GET','/product-lookup',params={'sku':product['sku']}).json()['matches']==[]

def test_assistance_duplicate_counts_and_scope(env):
    call=env['call']; body=env['body']
    a=call('admin','GET','/order-assistance',params={'title':body['title'],'customer_id':body['customer_id']}).json()
    assert env['order']['id'] in [o['id'] for o in a['duplicates']]
    for member in a['members']:
        actual=call('admin','GET','/orders',params={'period':'open','assignee':member['user_id']}).json()['total']
        assert member['open_count']==actual
    other=call('other','GET','/order-assistance',params={'title':body['title'],'customer_id':body['customer_id']}).json()
    assert other['duplicates']==[] and not set(m['user_id'] for m in other['members']) & {env['users']['admin']['id'],env['users']['member']['id']}

def test_collaborator_reads_all_but_denied_other_owner(env):
    call=env['call']; path='/orders/'+env['order']['id']
    r=call('member','GET',path)
    assert r.status_code==200 and r.json()['order']['can_edit'] is False
    r=call('member','PUT',path,json=env['body'])
    assert r.status_code==403 and r.json()['detail']
    r=call('other','GET',path)
    assert r.status_code==404 and r.json()['detail']

def test_collaborator_cannot_assign_others(env):
    o=env['create']('member','orders',{**env['body'],'title':env['prefix']+'_member'})
    assert o['assignee_id']==env['users']['member']['id']

def test_collaborator_creator_loses_edit_after_reassignment(env):
    body={**env['body'],'title':env['prefix']+'_reassigned'}
    o=env['create']('member','orders',body)
    r=env['call']('admin','PUT','/orders/'+o['id'],json=body)
    assert r.status_code==200
    r=env['call']('member','PUT','/orders/'+o['id'],json={**body,'notes':'TEST_unauthorized'})
    assert r.status_code==403, 'Creator can still edit after reassignment: '+str(r.status_code)

def test_foreign_supplier_and_product_rejected(env):
    for key,value in [('supplier_id',env['foreign']['id']),('product_id',env['foreign_product']['id'])]:
        items=copy.deepcopy(env['body']['items']); items[0][key]=value
        r=env['call']('admin','POST','/orders',json={**env['body'],'items':items})
        assert r.status_code==404 and r.json()['detail']

def test_edit_persistence_delivery_and_deadline_counts(env):
    call=env['call']; body={**env['body'],'title':env['prefix']+'_delivered'}
    o=env['create']('admin','orders',body)
    before=call('admin','GET','/dashboard').json()
    r=call('admin','PUT','/orders/'+o['id'],json={**body,'delivery_completed':True,'notes':'TEST_updated'})
    assert r.status_code==422
    for index, item in enumerate(o['items']):
        progress = call('admin','POST','/orders/'+o['id']+'/progress',json={
            'index':index, 'received_qty':item['qty'], 'delivered_qty':item['qty'],
            'expected_updated_at':o['updated_at']})
        assert progress.status_code==200, progress.text
        o=call('admin','GET','/orders/'+o['id']).json()['order']
    r=call('admin','PUT','/orders/'+o['id'],json={**body,'delivery_completed':True,'notes':'TEST_updated'})
    assert r.status_code==200
    saved=call('admin','GET','/orders/'+o['id']).json()['order']
    assert saved['delivered_at'] and saved['delivery_completed'] and not saved['is_closed']
    assert saved['notes']=='TEST_updated' and saved['assignee_id']==body['assignee_id'] and saved['delivery_address']==body['delivery_address']
    assert saved['items']==r.json()['items']
    after=call('admin','GET','/dashboard').json()
    assert after['counts']['late']==before['counts']['late']-1
    assert after['counts']['open']==before['counts']['open']
    assert o['id'] not in [i['id'] for i in call('admin','GET','/orders?period=late&limit=200').json()['items']]
    r=call('admin','PUT','/orders/'+o['id'],json={**body,'delivery_required':False,'delivery_completed':True})
    assert r.status_code==200 and r.json()['delivery_address']=='' and r.json()['delivered_at']==saved['delivered_at']

def test_delivery_requires_address(env):
    r=env['call']('admin','POST','/orders',json={**env['body'],'delivery_address':''})
    assert r.status_code==422 and 'morada' in r.json()['detail'].lower()

def test_status_quick_change(env):
    o=env['create']('admin','orders',{**env['body'],'title':env['prefix']+'_status'})
    status=next(s['id'] for s in env['me']['tenant']['statuses'] if s['id']!=o['status_id'])
    r=env['call']('admin','POST','/orders/'+o['id']+'/status',json={'status_id':status})
    assert r.status_code==200, 'Quick status response '+str(r.status_code)+': '+r.text
    saved=env['call']('admin','GET','/orders/'+o['id']).json()['order']
    assert saved['status_id']==status and saved['delivery_required'] is True

def test_search_csv_and_date_validation(env):
    call=env['call']
    for code in [env['product']['sku'],'4006381333931']:
        assert env['order']['id'] in [o['id'] for o in call('admin','GET','/search',params={'q':code}).json()['orders']]
    r=call('admin','GET','/export/orders.csv',params={'q':env['body']['reference']})
    assert r.status_code==200 and all(s in r.text for s in ['4006381333931','000001',env['suppliers'][0]['name'],env['suppliers'][1]['name'],'Entrega ao cliente','TEST_Rua 1'])
    r=call('admin','GET','/orders?due_from=2026-12-30&due_to=2026-01-01')
    assert r.status_code==422 and r.json()['detail']

def test_catalog_update_get_and_product_ean_validation(env):
    p=env['create']('admin','products',{'name':env['prefix']+'_editable','ean13':'4006381333931','sku':'000999','price':2})
    r=env['call']('admin','PUT','/products/'+p['id'],json={'name':p['name']+'_updated','ean13':p['ean13'],'sku':p['sku'],'price':3})
    assert r.status_code==200
    got=next(x for x in env['call']('admin','GET','/products?limit=500').json()['items'] if x['id']==p['id'])
    assert got['price']==3 and got['sku']=='000999' and got['name']==p['name']+'_updated'
    r=env['call']('admin','POST','/products',json={'name':env['prefix']+'_invalid','ean13':'4006381333932'})
    assert r.status_code==422 and r.json()['detail']

def test_routes_read_and_member_admin_denial(env):
    for path,key in [('/workspace','members'),('/team','members'),('/notifications','items'),('/dashboard','counts')]:
        r=env['call']('admin','GET',path)
        assert r.status_code==200 and key in r.json()
    r=env['call']('member','PATCH','/workspace',json={'name':'TEST_not_permitted'})
    assert r.status_code==403 and r.json()['detail']