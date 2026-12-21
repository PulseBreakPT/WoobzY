import {test} from 'node:test';
import assert from 'node:assert/strict';
import {orderDecision} from '../src/app/pages/order-decision.js';

const order={decision:{dimensions:{operational:'Em preparação',logistics:'awaiting_receipt',finance:'unpaid',risk:'attention',block:'blocked'}}};
test('renders the five independent states as readable label and value pairs in order',()=>{
  const text=orderDecision(order,'',true);
  assert.match(text,/class="decision-dimensions decision-states" aria-label="Estados independentes"/);
  assert.deepEqual([...text.matchAll(/data-state-dimension="(\w+)" data-ink="\w+"><dt>([^<]+)<\/dt><dd>([^<]+)<\/dd>/g)].map(([,k,l,v])=>[k,l,v]),[
    ['operational','Operacional','Em preparação'],['logistics','Logística','A aguardar receção'],['finance','Financeiro','Por pagar'],
    ['risk','Risco','Atenção'],['block','Bloqueio','Bloqueada']
  ]);
});
test('does not reintroduce risk and blocker for an archived order or invent an unavailable state',()=>{
  const text=orderDecision({...order,is_closed:true,decision:{dimensions:{...order.decision.dimensions,finance:null}}},'',true);
  assert.match(text,/data-state-dimension="logistics"/);
  assert.doesNotMatch(text,/data-state-dimension="(?:risk|block|finance)"/);
});
