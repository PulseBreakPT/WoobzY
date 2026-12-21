import test from 'node:test';
import assert from 'node:assert/strict';
import {communicationTemplates,communicationDialog,orderCommunicationActions} from '../src/app/pages/order-communication.js';

const sample={id:'a',number:'ENC-0001',due_date:'2026-12-20',notes:'Never include private notes',delivery_required:false};
test('past dates offer a delay message, not a future promise',()=>{
  const texts=communicationTemplates(sample,'2026-12-21');
  assert.deepEqual(texts.map(t=>t.key),['follow-up','delay']);
  assert.match(texts[1].text,/ENC-0001/);
  assert.doesNotMatch(texts[1].text,/Never include/);
});
test('future dates are indicative and delivery is only confirmed when recorded',()=>{
  assert.match(communicationTemplates({...sample,due_date:'2026-12-22'},'2026-12-21').find(t=>t.key==='expected').text,/22\/12\/2026.+indicativa/);
  assert.match(communicationTemplates({...sample,delivery_completed:true,is_closed:true},'2026-12-21').find(t=>t.key==='completed').text,/levantamento/);
  assert.deepEqual(communicationTemplates({...sample,is_closed:true},'2026-12-21').map(t=>t.key),['follow-up']);
});
test('order number is safely escaped in the copyable draft',()=>{
  const text=communicationDialog({...sample,number:'</textarea><img src=x>'},'2026-12-21');
  assert.doesNotMatch(text,/<img src=x>/);
  assert.match(text,/&lt;\/textarea&gt;/);
});
test('prevents opening another order or acting with no read permission',()=>{
  const app={orderDetail:{order:sample},ui:{params:['a']},can:()=>true,clock:{date:'2026-12-21'},pop:()=>assert.fail('wrong order')};
  orderCommunicationActions['order-message-open'](app,{dataset:{value:'b'}});
  orderCommunicationActions['order-message-open']({...app,can:()=>false},{dataset:{value:'a'}});
});
