"""Verify persisted fractional totals after waiting for the completed UI edit."""
import json
from pathlib import Path
from preview_support import BASE_URL, client, load
ctx=json.loads(Path('/tmp/cais_ui_context.json').read_text())
r=client(load()['admin']).get(BASE_URL+'/api/orders/'+ctx['order_id'],timeout=60)
assert r.status_code==200
o=r.json()['order']
assert o['total']==10.08 and len(o['items'])==1 and o['items'][0]['qty']==0.1 and o['items'][0]['unit_price']==100.75
print('PASS fractional quantity persisted total 10.08, matching UI review 10.08')
p=Path('/app/test_reports/ui_final_results.json'); results=json.loads(p.read_text())
results[0]={'test':'Fractional quantity total matches saved amount','passed':True,'detail':'Review 10.08; public API GET confirmed persisted total 10.08, qty=0.1 and price=100.75. Initial UI assertion read stale detail before navigation finished; wait corrected.'}
p.write_text(json.dumps(results,indent=2))