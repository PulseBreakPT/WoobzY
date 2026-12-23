import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isCancellationStatus,canCancelOrder,cancellationForm} from '../src/app/pages/order-cancellation.js';
const order={id:'a',can_edit:true,updated_at:'v1',customer_name:'Artigo <marcado>',number:'ENC-0001'};
const app={can:key=>key==='order:cancel',session:{tenant:{statuses:[{name:'Cancelada',closed:true}]}}};
test('limits cancellation to authorised open orders and excludes it from regular statuses',()=>{
  assert.equal(canCancelOrder(app,order),true);
  assert.equal(canCancelOrder(app,{...order,is_closed:true}),false);
  assert.equal(canCancelOrder({...app,can:()=>false},order),false);
  assert.equal(isCancellationStatus({name:'Cancelada',closed:false}),false);
  assert.equal(isCancellationStatus({name:'Cancelado',closed:true}),true);
});
test('prompts for a reason and captures the exact order version',()=>{
  const text=cancellationForm(app,order);
  assert.match(text,/data-record="a" data-version="v1"/);
  assert.match(text,/textarea required name="reason"/);
  assert.match(text,/Artigo &lt;marcado&gt;/);
  assert.match(text,/Confirmar cancelamento/);
  const empty=cancellationForm({...app,session:{tenant:{statuses:[]}}},order);
  assert.doesNotMatch(empty,/Confirmar cancelamento/);
  assert.match(empty,/Sem estado final/);
});
