"""Final evidence setup and ID-scoped cleanup for records created by this testing run."""
import json
import sys
from pathlib import Path
from preview_support import BASE_URL, client, load, ticket

if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='tickets':
        ticket('admin'); ticket('member'); print('Fresh tickets saved without logging')
    else:
        users=load(); admin=client(users['admin']); other=client(users['other'])
        ctx=json.loads(Path('/tmp/cais_ui_context.json').read_text())
        records=[('admin',kind,rid) for kind,rid in ctx['created']]
        # Recover only the first run's exact unique names after its fixture teardown used a member without delete permission.
        run='TEST_f6f2927f3f'
        names={'orders':{run+'_order',run+'_member',run+'_reassigned',run+'_delivered',run+'_status'},
               'products':{run+'_product',run+'_editable_updated',run+'_foreign_product'},
               'suppliers':{run+'_supplier1',run+'_supplier2',run+'_foreign_supplier'},'customers':{run+'_customer'}}
        for role,s in [('admin',admin),('other',other)]:
            for kind,allowed in names.items():
                data=s.get(BASE_URL+'/api/'+kind,params={'limit':200 if kind=='orders' else 500},timeout=60).json()
                for row in data['items']:
                    if row.get('title',row.get('name')) in allowed and row.get('created_by') in {users['admin']['id'],users['member']['id'],users['other']['id']}:
                        if kind=='orders': assert row['reference']==run and row['total']==24.98
                        records.append((role,kind,row['id']))
        Path('/app/test_reports/cleanup_ids.json').write_text(json.dumps(records,indent=2))
        for role,kind,rid in sorted(set(records),key=lambda x:0 if x[1]=='orders' else 1 if x[1]=='products' else 2):
            s=other if role=='other' else admin
            r=s.delete(BASE_URL+'/api/'+kind+'/'+rid,timeout=60)
            assert r.status_code in (200,404),(kind,rid,r.status_code,r.text)
            if kind=='orders': assert s.get(BASE_URL+'/api/orders/'+rid,timeout=60).status_code==404
            else: assert rid not in [d['id'] for d in s.get(BASE_URL+'/api/'+kind,params={'limit':500},timeout=60).json()['items']]
        print('Cleanup verified for',len(set(records)),'exact record IDs; dedicated accounts/workspaces retained')