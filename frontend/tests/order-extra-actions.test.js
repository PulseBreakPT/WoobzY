import test from 'node:test';
import assert from 'node:assert/strict';
import {paymentOptions} from '../src/app/pages/commercial.js';
import {contactAttemptNote, contactAttemptButton, orderContactActions, orderContactForms} from '../src/app/pages/order-contact-attempt.js';
import orders from '../src/app/pages/orders.js';
import {internalSummary} from '../src/app/pages/order-summary.js';

test('payment suggestions distinguish first deposit, remaining balance and recorded refund',()=>{
  const base={payment:{outstanding_cents:500,paid_cents:0}};
  assert.deepEqual(paymentOptions(base,'payment'),{limit:500,deposit:true});
  const refunded=[{kind:'payment',purpose:'deposit',amount_cents:100},{kind:'refund',amount_cents:100}];
  assert.deepEqual(paymentOptions(base,'payment',refunded),{limit:500,deposit:false});

  assert.equal(paymentOptions(base,'refund'),null);
  const partial={payment:{outstanding_cents:200,paid_cents:300}};
  assert.deepEqual(paymentOptions(partial,'payment'),{limit:200,deposit:false});
  assert.deepEqual(paymentOptions(partial,'refund'),{limit:300,deposit:false});
  assert.equal(paymentOptions({...base,cancellation:{}},'payment'),null);
});
test('formats a note with channel and outcome, with optional text',()=>{
  assert.equal(contactAttemptNote('phone'),'Tentativa de contacto com o cliente · Telefone · Sem resposta');
  assert.match(contactAttemptNote('email','  Voltar amanhã.  '),/Email · Sem resposta\nVoltar amanhã\.$/);
  assert.match(contactAttemptNote('sms','','reached'),/SMS · Contacto efetuado$/);
  assert.throws(()=>contactAttemptNote('sms','','bad'),/resultado/);
});
test('rejects unknown channel and oversize observations',()=>{
  assert.throws(()=>contactAttemptNote('bad'),/Escolha o canal/);
  assert.throws(()=>contactAttemptNote('phone','x'.repeat(401)),/400 caracteres/);
});
test('hides the action without note permission and blocks a stale or unauthorized form',async()=>{
  const order={id:'a',can_edit:true};
  const app={orderDetail:{order},ui:{params:['a']},can:()=>false};
  assert.equal(contactAttemptButton(app,order),'');
  await assert.rejects(orderContactForms['order-contact-attempt-save'](app,{}, {order_id:'a',channel:'phone'}),/Abra novamente/);
  app.can=()=>true;
  assert.match(contactAttemptButton(app,order),/Registar contacto/);
  await assert.rejects(orderContactForms['order-contact-attempt-save'](app,{}, {order_id:'outro',channel:'phone'}),/Abra novamente/);
});
test('opens a deliberate form carrying a safe immutable order identifier',()=>{
  const order={id:'a"b',can_edit:true};
  let content='';
  const app={orderDetail:{order},ui:{params:[order.id]},can:()=>true,pop:(_,text)=>{content=text;}};
  orderContactActions['order-contact-attempt'](app,{dataset:{value:order.id}});
  assert.match(content,/a&quot;b/);
  assert.match(content,/não envia nada ao cliente/);
  assert.match(content,/Guardar no histórico/);
});
test('summary uses existing order facts and limits financial and identifying data',()=>{
  const order={title:'Pedido',customer_name:'Nome do cliente',notes:'Privado',delivery_address:'Morada',payment:{outstanding_cents:700},
    decision:{focus:{title:'Rever o prazo'}},items:[{qty:10,delivered_qty:2},{qty:2,delivered_qty:2}]};
  const basic=internalSummary(order,{status:'Em preparação'});
  assert.match(basic,/Rever o prazo/);
  assert.match(basic,/1 de 2/);
  assert.doesNotMatch(basic,/saldo|Privado|Morada|Nome do cliente/i);
  assert.match(internalSummary(order,{includeFinance:true}),/Saldo por receber: 7/);
});


test('a localização histórica só permite remoção explícita e não abrir edição impossível',()=>{
  const order={id:'a',can_edit:true,updated_at:'v',items:[{name:'Peça',received_qty:1,delivered_qty:1,storage_position:'A2 <estante>'}]};
  let content='',title='';
  const app={orderDetail:{order},ui:{params:['a']},can:()=>true,pop:(t,c)=>{title=t;content=c;}};
  orders.actions['order-storage-position'](app,{dataset:{value:'0'}});
  assert.equal(title,'Remover última localização');
  assert.match(content,/A2 &lt;estante&gt;/);
  assert.match(content,/Remover localização/);
  assert.doesNotMatch(content,/name="position"/);
  assert.equal(app.storagePositionEdit.removeOnly,true);
  order.items[0].delivered_qty=0;
  orders.actions['order-storage-position'](app,{dataset:{value:'0'}});
  assert.match(content,/name="position"/);
  assert.equal(app.storagePositionEdit.removeOnly,false);
});
