import test from 'node:test';
import assert from 'node:assert/strict';
import {customerContactHistory} from '../src/app/pages/customer-contact-history.js';

test('shows only attempt metadata, safe text and link to the order',()=>{
  const text=customerContactHistory('Cliente <nome>',{limited:true,items:[{channel:'Email',number:'ENC-1',
    order_id:'ord-1',at:'2026-12-21T14:00:00Z',user_name:'<Alex>',text:'Nota que não deve aparecer'}]});
  assert.match(text,/Cliente &lt;nome&gt;/);
  assert.match(text,/Email · Sem resposta/);
  assert.match(text,/&lt;Alex&gt;/);
  assert.match(text,/encomendas\/ord-1/);
  assert.match(text,/até 100 encomendas/);
  assert.doesNotMatch(text,/Nota que não deve aparecer/);
});
test('shows an honest empty state rather than a disabled or broken action',()=>{
  const text=customerContactHistory('Cliente',{items:[]});
  assert.match(text,/Não há tentativas sem resposta nas encomendas visíveis/);
  assert.doesNotMatch(text,/Abrir encomenda/);
});
