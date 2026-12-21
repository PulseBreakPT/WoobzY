import {test} from 'node:test';
import assert from 'node:assert/strict';
import {availableForDamage,canReportDamage,orderDamageActions} from '../src/app/pages/order-damage.js';
test('registo de dano restringe-se a unidades recebidas e ainda disponíveis',()=>{
  const item={received_qty:3.5,delivered_qty:2};
  const order={can_edit:true};
  const app={can:key=>key==='order:update'};
  assert.equal(availableForDamage(item),1.5);
  assert.equal(canReportDamage(app,order,item),true);
  assert.equal(canReportDamage(app,{...order,blocked:true},item),false);
  assert.equal(canReportDamage(app,{...order,is_closed:true},item),false);
  assert.equal(canReportDamage(app,order,{received_qty:1,delivered_qty:1}),false);
  assert.equal(canReportDamage({can:()=>false},order,item),false);
});
test('diálogo mostra o efeito explícito e não altera as quantidades',()=>{
  const item={name:'Peça <A>',received_qty:4,delivered_qty:1};
  const app={can:()=>true,ui:{params:['o']},orderDetail:{order:{id:'o',can_edit:true,items:[item],updated_at:'v'}},
    pop(title,body){this.body=body;}};
  orderDamageActions['order-damage'](app,{dataset:{value:'0'}});
  assert.match(app.body,/Registar dano e bloquear/);
  assert.match(app.body,/Peça &lt;A&gt;/);
  assert.equal(app.damageEdit.max,3);
  assert.equal(item.received_qty,4);
});
