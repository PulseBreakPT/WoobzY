"""Supplemental real UI tests: guidance, duplicate confirmation, suggestions, responsive steps, catalog."""
import json
import os
from pathlib import Path
ctx=json.loads(Path('/tmp/cais_ui_context.json').read_text()); results=[]
def record(name,ok,detail=''):
    results.append({'test':name,'passed':ok,'detail':detail}); print(('PASS ' if ok else 'FAIL ')+name+(': '+str(detail) if detail else ''))
async def pick(name,value):
    index=await page.get_by_test_id('select-'+name).evaluate('(el,v)=>Array.from(el.options).findIndex(o=>o.value===v)',value)
    assert index>=0
    await page.get_by_test_id('select-'+name+'-trigger').click()
    await page.wait_for_timeout(200)
    await page.get_by_test_id('select-'+name+'-option-'+str(index)).click(force=True)
async def api(path,method='GET',body=None):
    return await page.evaluate('''async({path,method,body})=>{const token=await window.Clerk.session.getToken(); const r=await fetch('/api'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};}''',{'path':path,'method':method,'body':body})
async def overflow_steps(label):
    for width in [1440,1024,768,320]:
        await page.set_viewport_size({'width':width,'height':1024 if width==768 else 1080 if width>=1024 else 844})
        bad=await page.evaluate('document.documentElement.scrollWidth>innerWidth || document.querySelector("dialog[open]").scrollWidth>document.querySelector("dialog[open]").clientWidth+1')
        btn=page.get_by_test_id('order-save-submit')
        await btn.scroll_into_view_if_needed()
        reachable=await btn.evaluate('(el)=>{const r=el.getBoundingClientRect(); return r.width>0 && r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1;}')
        record(label+' width '+str(width),not bad and reachable,'overflow='+str(bad)+' footer_reachable='+str(reachable))
try:
    await page.set_viewport_size({'width':1920,'height':1080})
    await page.wait_for_function('window.Clerk?.loaded',timeout=30000)
    ticket=Path('/tmp/clerk_ticket_admin').read_text().strip(); os.remove('/tmp/clerk_ticket_admin')
    await page.evaluate('''async(ticket)=>{const si=await window.Clerk.client.signIn.create({strategy:'ticket',ticket});await window.Clerk.setActive({session:si.createdSessionId});}''',ticket)
    await page.goto(ctx['base_url']+'/')
    await page.get_by_test_id('dashboard-company').wait_for(timeout=30000)
    dash=(await api('/dashboard'))['data']; today=dash['today']
    bar=page.get_by_test_id('deadline-day-'+today)
    chart_count=int(await bar.locator('strong').inner_text())
    await bar.click()
    await page.get_by_test_id('order-result-count').wait_for()
    count=int((await page.get_by_test_id('order-result-count').inner_text()).split()[0])
    record('Deadline chart drilldown matches pending-delivery count',count==chart_count,'chart='+str(chart_count)+' list='+str(count))
    await page.get_by_test_id('search-button').click()
    await page.get_by_test_id('search-input').fill(ctx['product']['sku'])
    await page.get_by_test_id('search-order-'+ctx['order_id']).wait_for()
    await page.get_by_test_id('search-order-'+ctx['order_id']).click()
    await page.get_by_test_id('order-details').wait_for()
    record('Global search by SKU opens saved order',True)
    await page.goto(ctx['base_url']+'/#inicio')
    await page.get_by_test_id('dashboard-company').wait_for()
    await page.get_by_test_id('text-size-button').click()
    await page.get_by_test_id('order-new').click()
    await page.get_by_test_id('input-title').fill(ctx['prefix']+'_Wizard')
    await pick('customer-id',ctx['customer']['id'])
    await page.get_by_test_id('input-reference').fill(ctx['prefix']+'_Ref')
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('order-item-add').click()
    await pick('item-0-product-id',ctx['product']['id'])
    assert await page.get_by_test_id('input-item-0-name').input_value()==ctx['product']['name']
    await page.get_by_test_id('order-item-add').click()
    await pick('item-1-product-id',ctx['product']['id'])
    record('Product selector prefills name, codes and price',await page.get_by_test_id('input-item-1-unit-price').input_value()=='12.34')
    await overflow_steps('Large-text items step')
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('delivery-mode-no').wait_for()
    before=await page.get_by_test_id('select-assignee-id').input_value()
    suggestion=page.locator('[data-act="order-use-owner"]')
    value=await suggestion.get_attribute('data-value')
    assert before==''
    await suggestion.click()
    assert await page.get_by_test_id('select-assignee-id').input_value()==value
    await page.get_by_test_id('order-date-0').click()
    assert not await page.get_by_test_id('input-delivery_completed').is_checked()
    record('Owner and date suggestions require explicit action',True)
    await page.get_by_test_id('delivery-mode-yes').check()
    await page.get_by_test_id('order-use-address').click()
    await overflow_steps('Large-text delivery step')
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('wizard-duplicates').wait_for()
    await page.get_by_test_id('wizard-repeated-items').wait_for()
    await page.get_by_test_id('order-save-submit').click()
    await page.get_by_test_id('order-save-error').filter(has_text='Confirme').wait_for()
    record('Duplicate confirmation blocks submission; repeated item warning shown',True)
    await page.get_by_test_id('input-confirm_duplicate').check()
    await overflow_steps('Large-text review step')
    ids=await page.locator('dialog [data-testid]:visible').evaluate_all('(els)=>{const a=els.map(e=>e.dataset.testid); return a.filter((x,i)=>a.indexOf(x)!==i)}')
    record('Wizard repeated lines have unique visible testids',not ids,str(ids))
    await page.get_by_test_id('close').click(); await page.get_by_test_id('discard').click()
    await page.set_viewport_size({'width':1920,'height':1080})
    await page.get_by_test_id('help-header').click()
    assert 'Não são feitas alterações automáticas' in await page.locator('dialog[open]').inner_text()
    await page.get_by_test_id('close').click()
    record('Help opens and explains explicit suggestions',True)
except Exception as e:
    record('Supplemental workflow',False,str(e))

try:
    await page.goto(ctx['base_url']+'/#produtos')
    await page.get_by_test_id('catalog-new-produtos').wait_for()
    await page.get_by_test_id('catalog-new-produtos').click()
    await page.get_by_test_id('input-name').fill(ctx['prefix']+'_UI_Product')
    await page.get_by_test_id('input-sku').fill('000777')
    await page.get_by_test_id('input-ean13').fill('4006381333932')
    await page.get_by_test_id('catalog-save-submit').click()
    await page.get_by_test_id('catalog-save-error').filter(has_text='EAN13').wait_for()
    await page.get_by_test_id('input-ean13').fill('4006381333931')
    await page.get_by_test_id('input-price').fill('5.50')
    async with page.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/api/products')) as info:
        await page.get_by_test_id('catalog-save-submit').click()
    p=await (await info.value).json(); ctx['created'].append(['products',p['id']]);Path('/tmp/cais_ui_context.json').write_text(json.dumps(ctx))
    await page.get_by_test_id('catalog-edit-'+p['id']).click()
    assert await page.get_by_test_id('input-sku').input_value()=='000777'
    await page.get_by_test_id('input-price').fill('6.50')
    await page.get_by_test_id('catalog-save-submit').click()
    await page.get_by_test_id('product-price-'+p['id']).filter(has_text='6,50').wait_for()
    record('Product form validates EAN13, creates and edits persisted product',True)
    for route,kind in [('clientes','customers'),('fornecedores','suppliers')]:
        await page.goto(ctx['base_url']+'/#'+route)
        await page.get_by_test_id('catalog-new-'+route).wait_for()
        await page.get_by_test_id('catalog-new-'+route).click()
        await page.get_by_test_id('input-name').fill(ctx['prefix']+'_UI_'+kind)
        await page.get_by_test_id('input-email').fill('test@example.com')
        async with page.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/api/'+kind)) as info:
            await page.get_by_test_id('catalog-save-submit').click()
        obj=await (await info.value).json(); ctx['created'].append([kind,obj['id']]); Path('/tmp/cais_ui_context.json').write_text(json.dumps(ctx))
        await page.get_by_test_id('catalog-edit-'+obj['id']).click()
        assert await page.get_by_test_id('input-email').input_value()=='test@example.com'
        await page.get_by_test_id('input-phone').fill('TEST_5550100')
        await page.get_by_test_id('catalog-save-submit').click()
        await page.get_by_test_id('catalog-phone-'+obj['id']).wait_for()
        record(kind+' UI create and edit persist',True)
except Exception as e:
    record('Catalog forms',False,str(e))

error_text=await page.evaluate('''() => { const errorElements = Array.from(document.querySelectorAll('.error, [class*="error"], [id*="error"]')); return errorElements.map(el => el.textContent).join(", "); }''')
print('Found error message: '+error_text if error_text else 'No error messages found on the page')
Path('/app/test_reports/ui_followup_results.json').write_text(json.dumps(results,indent=2))