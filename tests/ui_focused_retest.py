"""Authenticated public-preview regression; executed by the browser runner async wrapper."""
import json
import os
import sys
from pathlib import Path
sys.path.insert(0,'/app/backend/tests')
from preview_support import client, load
ctx=json.loads(Path('/tmp/cais_retest_context.json').read_text())
results=[]
def record(name,ok,detail=''):
    results.append(dict(test=name,passed=ok,detail=detail))
    print(('PASS ' if ok else 'FAIL ')+name+(': '+detail if detail else ''))
async def api(path,method='GET',body=None):
    return await page.evaluate('''async({path,method,body})=>{const token=await window.Clerk.session.getToken();const r=await fetch('/api'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};}''',dict(path=path,method=method,body=body))
async def signin(role):
    await page.goto(ctx['base_url']+'/sign-in')
    await page.wait_for_function('window.Clerk?.loaded',timeout=30000)
    f='/tmp/clerk_ticket_'+role
    ticket=Path(f).read_text().strip();os.remove(f)
    await page.evaluate('''async(ticket)=>{if(window.Clerk.session)await window.Clerk.signOut();const si=await window.Clerk.client.signIn.create({strategy:'ticket',ticket});await window.Clerk.setActive({session:si.createdSessionId});}''',ticket)
    await page.goto(ctx['base_url']+'/')
    await page.get_by_test_id('dashboard-company').wait_for(timeout=30000)
try:
    await page.set_viewport_size({'width':1920,'height':1080})
    await signin('admin')
    record('Lazy-loaded workspace renders after sign-in',True)
    await page.reload()
    await page.get_by_test_id('dashboard-company').wait_for(timeout=30000)
    record('Lazy-loaded workspace renders after refresh',True)
    bar=page.get_by_test_id('deadline-day-'+ctx['today'])
    chart_count=int(await bar.locator('strong').inner_text())
    async with page.expect_response(lambda r:'/api/orders?' in r.url and r.request.method=='GET') as response:
        await bar.click()
    r=await response.value
    listing=await r.json()
    await page.get_by_test_id('order-result-count').wait_for()
    assert listing['total']==chart_count
    assert 'period=pending' in r.url and 'due_from='+ctx['today'] in r.url and 'due_to='+ctx['today'] in r.url
    assert await page.get_by_test_id('order-row-'+ctx['orders']['pending']['id']).is_visible()
    assert await page.get_by_test_id('order-row-'+ctx['orders']['completed']['id']).count()==0
    record('Chart count equals pending list; same-date completed order excluded',True,'chart/list='+str(chart_count))
    assert await page.get_by_test_id('select-period').input_value()=='pending'
    await page.get_by_test_id('input-q').fill(ctx['prefix'])
    async with page.expect_response(lambda r:'/api/orders?' in r.url and r.request.method=='GET') as response:
        await page.get_by_test_id('order-filter-submit').click()
    r=await response.value; listing=await r.json()
    assert 'period=pending' in r.url and 'due_from='+ctx['today'] in r.url and 'due_to='+ctx['today'] in r.url
    assert ctx['orders']['completed']['id'] not in [o['id'] for o in listing['items']]
    assert await page.get_by_test_id('select-period').input_value()=='pending'
    record('Search preserves pending period and selected date range',True)
    async with page.expect_response(lambda r:'/api/orders?' in r.url and r.request.method=='GET') as response:
        await page.get_by_test_id('advanced-filter-submit').click()
    r=await response.value
    assert 'period=pending' in r.url and 'due_from='+ctx['today'] in r.url and 'due_to='+ctx['today'] in r.url
    record('Advanced filter submit preserves pending period and dates',True)
except Exception as e:
    record('Dashboard / lazy-load regression',False,str(e))

try:
    await signin('member')
    oid=ctx['orders']['member']['id']; path='/orders/'+oid
    await page.goto(ctx['base_url']+'/#encomendas/'+oid)
    await page.get_by_test_id('order-details').wait_for()
    assert await page.get_by_test_id('order-edit').is_visible()
    record('Member creator initially has assigned edit button',True)
    admin=client(load()['admin'])
    body={**ctx['body'],'title':ctx['orders']['member']['title'],'assignee_id':ctx['users']['admin']}
    r=admin.put(ctx['base_url']+'/api'+path,json=body,timeout=60)
    assert r.status_code==200 and r.json()['assignee_id']==ctx['users']['admin']
    await page.reload()
    await page.get_by_test_id('order-details').wait_for()
    assert await page.get_by_test_id('order-edit').count()==0
    got=await api(path)
    assert got['status']==200 and got['data']['order']['can_edit'] is False
    record('Reassigned creator retains GET200 but loses edit button',True)
    for label,method,suffix,payload in [
        ('update','PUT','',{**body,'notes':'TEST_denied'}),
        ('status','POST','/status',{'status_id':ctx['alternate_status']}),
        ('note','POST','/notes',{'text':'TEST_denied'})]:
        denied=await api(path+suffix,method,payload)
        assert denied['status']==403 and denied['data'].get('detail'),(label,denied['status'])
        record('Reassigned creator '+label+' mutation returns 403',True)
    upload=await page.evaluate('''async(path)=>{const token=await window.Clerk.session.getToken();const f=new FormData();f.append('file',new Blob(['TEST_denied'],{type:'text/plain'}),'TEST_denied.txt');const r=await fetch('/api'+path+'/documents',{method:'POST',headers:{Authorization:'Bearer '+token},body:f});return {status:r.status,data:await r.json()};}''',path)
    assert upload['status']==403 and upload['data'].get('detail')
    record('Reassigned creator document upload returns 403',True)
    after=await api(path)
    assert after['data']['order']['notes']=='TEST_original'
    assert not after['data']['documents'] and not any(e['text']=='TEST_denied' for e in after['data']['events'])
    record('Denied mutations leave order, events and documents unchanged',True)
    r=admin.put(ctx['base_url']+'/api'+path,json={**body,'assignee_id':ctx['users']['member']},timeout=60)
    assert r.status_code==200
    await page.reload();await page.get_by_test_id('order-details').wait_for()
    assert await page.get_by_test_id('order-edit').is_visible()
    edited=await api(path,'PUT',{**body,'notes':'TEST_reassigned_back'})
    assert edited['status']==200
    saved=await api(path)
    assert saved['data']['order']['notes']=='TEST_reassigned_back' and saved['data']['order']['assignee_id']==ctx['users']['member']
    record('Reassignment back restores edit button and persisted member update',True)
except Exception as e:
    record('Member reassignment regression',False,str(e))
error_text=await page.evaluate('''() => { const errorElements = Array.from(document.querySelectorAll('.error, [class*="error"], [id*="error"]')); return errorElements.map(el => el.textContent).join(", "); }''')
print('Found error message: '+error_text if error_text else 'No error messages found on the page')
Path('/app/test_reports/ui_focused_results.json').write_text(json.dumps(results,indent=2))