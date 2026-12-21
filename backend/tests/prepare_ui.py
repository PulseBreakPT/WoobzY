"""Prepare only uniquely named UI test records and obtain a fresh admin ticket."""
import json
import uuid
from pathlib import Path
from preview_support import BASE_URL, load, client, ticket

if __name__=='__main__':
    users=load(); admin=client(users['admin']); created=[]; prefix='TEST_UI_'+uuid.uuid4().hex[:8]
    def create(kind,body):
        r=admin.post(BASE_URL+'/api/'+kind,json=body,timeout=60)
        assert r.status_code==201,(kind,r.status_code)
        d=r.json(); created.append((kind,d['id'])); return d
    a=create('suppliers',{'name':prefix+'_SupplierA'})
    b=create('suppliers',{'name':prefix+'_SupplierB'})
    c=create('customers',{'name':prefix+'_Customer','address':'TEST_Rua do Cais 5','email':'test@example.com'})
    p=create('products',{'name':prefix+'_Product','sku':'00'+prefix,'ean13':'4006381333931','price':12.34,'supplier_id':a['id']})
    Path('/tmp/cais_ui_context.json').write_text(json.dumps({'prefix':prefix,'created':created,'suppliers':[a,b],'customer':c,'product':p,'admin':users['admin']['id'],'base_url':BASE_URL}))
    ticket(); print('UI fixtures and fresh ticket saved; no secrets logged')