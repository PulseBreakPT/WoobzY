"""Executed by browser_automation inside an async function; real Clerk and real app APIs."""
import os
import json
from pathlib import Path

ctx=json.loads(Path('/tmp/cais_ui_context.json').read_text())
results=[]
errors=[]
page.on('pageerror',lambda e:errors.append(str(e)))

def record(name,ok,detail=''):
    results.append({'test':name,'passed':ok,'detail':detail})
    print(('PASS ' if ok else 'FAIL ')+name+(': '+str(detail) if detail else ''))

async def pick(name,value):
    model=page.get_by_test_id('select-'+name)
    index=await model.evaluate('(el,value)=>Array.from(el.options).findIndex(o=>o.value===value)',value)
    assert index>=0,(name,value)
    await page.get_by_test_id('select-'+name+'-trigger').click()
    await page.wait_for_timeout(200)
    await page.get_by_test_id('select-'+name+'-option-'+str(index)).click(force=True)

async def api(path,method='GET',body=None):
    return await page.evaluate('''async({path,method,body})=>{const token=await window.Clerk.session.getToken();const r=await fetch('/api'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};}''',{'path':path,'method':method,'body':body})

await page.set_viewport_size({'width':1920,'height':1080})
try:
    await page.wait_for_function('window.Clerk?.loaded',timeout=30000)
    ticket=Path('/tmp/clerk_ticket_admin').read_text().strip(); os.remove('/tmp/clerk_ticket_admin')
    await page.evaluate('''async(ticket)=>{const si=await window.Clerk.client.signIn.create({strategy:'ticket',ticket});await window.Clerk.setActive({session:si.createdSessionId});}''',ticket)
    await page.goto(ctx['base_url']+'/')
    await page.get_by_test_id('dashboard-company').wait_for(timeout=30000)
    record('Authenticated dashboard',True)
    await page.screenshot(path='/tmp/cais_dashboard.jpg',quality=40,full_page=False)
    await page.get_by_test_id('order-new').click()
    await page.get_by_test_id('input-title').wait_for()
    await page.get_by_test_id('order-save-submit').click()
    assert await page.get_by_test_id('input-title').evaluate('(el)=>!el.validity.valid')
    record('Step 1 empty title blocks continuation',True)
    await page.get_by_test_id('input-title').fill(ctx['prefix']+'_Wizard')
    await pick('customer-id',ctx['customer']['id'])
    await page.get_by_test_id('input-reference').fill(ctx['prefix']+'_Ref')
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('order-item-add').wait_for()
    await page.get_by_test_id('order-back').click()
    assert await page.get_by_test_id('input-title').input_value()==ctx['prefix']+'_Wizard'
    assert await page.get_by_test_id('select-customer-id').input_value()==ctx['customer']['id']
    record('Back preserves request values',True)
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('order-item-add').click()
    await page.get_by_test_id('input-item-0-sku').fill(ctx['product']['sku'])
    await page.get_by_test_id('order-code-lookup-0').click()
    await page.get_by_test_id('code-lookup-result-0').filter(has_text='preenchido').wait_for()
    assert await page.get_by_test_id('input-item-0-name').input_value()==ctx['product']['name']
    assert await page.get_by_test_id('input-item-0-ean13').input_value()=='4006381333931'
    assert await page.get_by_test_id('select-item-0-supplier-id').input_value()==ctx['suppliers'][0]['id']
    record('Exact SKU lookup prefills known product and supplier',True)
    await page.get_by_test_id('input-item-0-qty').fill('2')
    await page.get_by_test_id('input-item-0-ean13').fill('4006381333932')
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('order-save-error').filter(has_text='EAN13').wait_for()
    assert 'Passo 2' in await page.get_by_test_id('wizard-step-caption').inner_text()
    record('Invalid EAN13 blocked in step 2',True)
    await page.get_by_test_id('input-item-0-ean13').fill('4006381333931')
    await page.get_by_test_id('order-item-add').click()
    await page.get_by_test_id('input-item-1-sku').fill('000001')
    await page.get_by_test_id('order-code-lookup-1').click()
    await page.get_by_test_id('code-lookup-result-1').filter(has_text='não encontrado').wait_for()
    await page.get_by_test_id('input-item-1-name').fill('TEST_Manual Item')
    await page.get_by_test_id('input-item-1-qty').fill('3')
    await page.get_by_test_id('input-item-1-unit-price').fill('0.10')
    await pick('item-1-supplier-id',ctx['suppliers'][1]['id'])
    await page.get_by_test_id('input-notes').fill('TEST_Observações preservadas')
    assert '24,98' in await page.get_by_test_id('wizard-summary-total').inner_text()
    record('Unknown code manual line, two suppliers and live total',True)
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('delivery-mode-yes').wait_for()
    assert await page.get_by_test_id('select-assignee-id').input_value()==''
    await page.get_by_test_id('delivery-mode-yes').check()
    await page.get_by_test_id('order-save-submit').click()
    assert await page.get_by_test_id('input-delivery-address').evaluate('(el)=>!el.validity.valid')
    record('Delivery address required only in delivery mode',True)
    await page.get_by_test_id('order-use-address').click()
    assert await page.get_by_test_id('input-delivery-address').input_value()==ctx['customer']['address']
    await page.get_by_test_id('order-save-submit').click()
    assert await page.get_by_test_id('select-assignee-id').evaluate('(el)=>!el.validity.valid')
    await pick('assignee-id',ctx['admin'])
    await page.get_by_test_id('order-date-0').click()
    await page.get_by_test_id('input-delivery_completed').check()
    await page.get_by_test_id('delivery-mode-no').check()
    assert await page.get_by_test_id('input-delivery_completed').is_checked()
    assert await page.get_by_test_id('input-delivery-address').count()==0
    await page.get_by_test_id('delivery-mode-yes').check()
    assert await page.get_by_test_id('input-delivery_completed').is_checked()
    assert await page.get_by_test_id('input-delivery-address').input_value()==ctx['customer']['address']
    record('Explicit owner, address suggestion and independent delivery flags',True)
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('wizard-review').wait_for()
    assert '000001' in await page.get_by_test_id('wizard-review-line-1').inner_text()
    assert ctx['suppliers'][1]['name'] in await page.get_by_test_id('wizard-review-line-1').inner_text()
    await page.screenshot(path='/tmp/cais_wizard_review.jpg',quality=40,full_page=False)
    posts=[]
    page.on('request',lambda req: posts.append(req.url) if req.method=='POST' and req.url.endswith('/api/orders') else None)
    await page.get_by_test_id('order-save-submit').dblclick()
    await page.get_by_test_id('order-details').wait_for(timeout=15000)
    oid=page.url.split('#encomendas/')[1]
    ctx['order_id']=oid; ctx['created'].insert(0,['orders',oid]); Path('/tmp/cais_ui_context.json').write_text(json.dumps(ctx))
    saved=(await api('/orders/'+oid))['data']['order']
    assert saved['total']==24.98 and saved['delivery_completed'] and saved['delivered_at'] and not saved['is_closed']
    assert saved['items'][1]['sku']=='000001' and saved['assignee_id']==ctx['admin']
    listing=(await api('/orders?q='+ctx['prefix']+'_Ref'))['data']
    assert listing['total']==1 and len(posts)==1
    record('Review double-submit creates exactly one persisted correct order',True)
    await page.reload()
    await page.get_by_test_id('order-details').wait_for()
    await page.get_by_test_id('order-edit').click()
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('input-item-1-sku').wait_for()
    assert await page.get_by_test_id('input-item-1-sku').input_value()=='000001'
    assert await page.get_by_test_id('select-item-1-supplier-id').input_value()==ctx['suppliers'][1]['id']
    await page.get_by_test_id('input-notes').fill('TEST_Edit persisted')
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('input-delivery-address').wait_for()
    assert await page.get_by_test_id('input-delivery_completed').is_checked()
    assert await page.get_by_test_id('select-assignee-id').input_value()==ctx['admin']
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('wizard-review').wait_for()
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('order-notes').filter(has_text='TEST_Edit persisted').wait_for()
    record('Edit/reload preserves items, suppliers, owner, delivery, address and notes',True)
except Exception as e:
    record('Wizard workflow',False,str(e))

try:
    if await page.locator('dialog[open]').count():
        await page.get_by_test_id('close').click()
        if await page.get_by_test_id('discard').is_visible(): await page.get_by_test_id('discard').click()
    for route in ['inicio','encomendas','clientes','fornecedores','produtos','equipa','definicoes']:
        await page.goto(ctx['base_url']+'/#'+route)
        await page.get_by_test_id('page-title').wait_for()
        await page.locator('[data-testid="loading"]').wait_for(state='detached')
        assert not await page.get_by_test_id('boot-error').count()
        record('Route '+route,True,await page.get_by_test_id('page-title').inner_text())
    await page.goto(ctx['base_url']+'/#inicio')
    await page.get_by_test_id('dashboard-company').wait_for()
    await page.get_by_test_id('text-size-button').click()
    await page.reload()
    await page.get_by_test_id('dashboard-company').wait_for()
    assert await page.locator('html').get_attribute('data-text-size')=='large'
    record('Larger text persists after reload',True)
    for size in [{'width':1440,'height':1080},{'width':1024,'height':1080},{'width':768,'height':1024},{'width':320,'height':844}]:
        await page.set_viewport_size(size)
        for route in ['inicio','encomendas']:
            await page.goto(ctx['base_url']+'/#'+route)
            await page.get_by_test_id('page-title').wait_for()
            await page.locator('[data-testid="loading"]').wait_for(state='detached')
            overflow=await page.evaluate('document.documentElement.scrollWidth>window.innerWidth')
            record('Large text '+route+' width '+str(size['width']),not overflow)
        await page.get_by_test_id('order-new').click()
        await page.get_by_test_id('input-title').wait_for()
        overflow=await page.locator('dialog[open]').evaluate('(el)=>el.scrollWidth>el.clientWidth+1')
        record('Large text wizard width '+str(size['width']),not overflow)
        await page.get_by_test_id('input-title').fill('TEST_Discard')
        await page.get_by_test_id('close').click()
        await page.get_by_test_id('stay').click()
        assert await page.get_by_test_id('input-title').input_value()=='TEST_Discard'
        await page.get_by_test_id('close').click()
        await page.get_by_test_id('discard').click()
    record('Cancel/discard protection preserves draft when staying',True)
    await page.get_by_test_id('mobile-menu').click()
    await page.get_by_test_id('drawer-nav-produtos').click()
    await page.get_by_test_id('page-title').filter(has_text='Produtos').wait_for()
    record('Mobile menu navigates to products',True)
    ids=await page.locator('[data-testid]:visible').evaluate_all('(els)=>{const ids=els.map(e=>e.dataset.testid);return ids.filter((id,i)=>ids.indexOf(id)!==i)}')
    record('No duplicate visible data-testid',not ids,str(ids))
except Exception as e:
    record('Navigation/responsive workflow',False,str(e))

error_text=await page.evaluate('''() => { const errorElements = Array.from(document.querySelectorAll('.error, [class*="error"], [id*="error"]')); return errorElements.map(el => el.textContent).join(", "); }''')
print('Found error message: '+error_text if error_text else 'No error messages found on the page')
record('No uncaught browser errors',not errors,str(errors))
Path('/app/test_reports/ui_results.json').write_text(json.dumps(results,indent=2))