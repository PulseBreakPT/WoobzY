import test from 'node:test';
import assert from 'node:assert/strict';
import {canCompleteOrder,completionForm,orderCompletionForms} from '../src/app/pages/order-completion.js';

const order={id:'a',number:'ENC-0001',customer_name:'Tema <exemplo>',updated_at:'v1',can_edit:true};
const states=[{id:'one',name:'Entregue'}];
const app={can:key=>key==='order:update',ui:{params:['a']},orderDetail:{order,closure_statuses:states}};
test('conclusion requires permission and a server-provided valid final state',()=>{
  assert.equal(canCompleteOrder(app,order),true);
  assert.equal(canCompleteOrder(app,{...order,is_closed:true}),false);
  assert.equal(canCompleteOrder({...app,can:()=>false},order),false);
  assert.equal(canCompleteOrder({...app,orderDetail:{order,closure_statuses:[]}},order),false);
});
test('confirming shows a safe single state or requires explicit choice among alternatives',()=>{
  const text=completionForm(order,states);
  assert.match(text,/data-version="v1"/);
  assert.match(text,/name="status_id" value="one"/);
  assert.match(text,/Tema &lt;exemplo&gt;/);
  assert.match(completionForm(order,[...states,{id:'two',name:'Levantado'}]),/<select name="status_id"[^>]+required/);
});
test('the form rejects a state outside the options before making a request',async()=>{
  await assert.rejects(orderCompletionForms['order-complete-save'](app,{dataset:{record:'a',version:'v1'}},{status_id:'cancel'}),/estado final válido/);
});
