import {test} from 'node:test';
import assert from 'node:assert/strict';
import {totals} from '../src/app/pages/order-wizard-model.js';
import {cents,decimal,quantityLines,readQuantities,facts} from '../src/app/pages/kit.js';
import {lineText} from '../src/app/pages/order-plan.js';
import {margin} from '../src/app/pages/catalog-fields.js';
import {cancellationForm} from '../src/app/pages/order-cancellation.js';
import {detailSections} from '../src/app/pages/order-focus.js';

test('descontos de linha e de encomenda são exatos e não tocam nos portes',()=>{
  const items=[{qty:'3',unit_price:'9.99',discount_pct:'12.5'},{qty:'1',unit_price:'4.50',shipping:true}];
  assert.equal(totals({items,discount_pct:0}).value,30.72);
  assert.equal(totals({items,discount_pct:10}).value,28.1);
  assert.equal(totals({items:[{qty:'1',unit_price:'10',discount_pct:'100'}]}).value,0);
  assert.equal(totals({items:[{qty:'1',unit_price:'10',discount_pct:'101'}]}).valid,false);
});
test('valores e quantidades escritos à portuguesa',()=>{
  assert.equal(cents('1.250,40'),125040);
  assert.equal(cents(''),null);
  assert.throws(()=>cents('abc','Portes'),/Portes/);
  assert.equal(decimal('2,5'),2.5);
  const rows=[{id:'a',name:'Peça <1>',max:3}];
  assert.match(quantityLines(rows),/Peça &lt;1&gt;/);
  assert.throws(()=>readQuantities(rows,{qty_a:'4'}),/máximo é 3/);
  assert.equal(readQuantities(rows,{qty_a:'0'}).length,0);
  assert.match(facts([['A','1'],false]),/<dt>A<\/dt>/);
});
test('o plano diz o que há, o que falta e a alternativa mais rápida',()=>{
  assert.equal(lineText({in_stock:5,to_buy:0}),'Em stock');
  const text=lineText({in_stock:2,to_buy:3,eta:'2026-12-28',alternative:{name:'Rápido',eta:'2026-12-24'}});
  assert.match(text,/2 em stock · 3 a comprar, chega a 28\/12\/2026 · mais cedo em Rápido/);
});
test('a margem usa o preço sem IVA',()=>{ assert.equal(margin(12.3,5,23),50); assert.equal(margin(10,null),null); });
test('cancelar uma encomenda paga e recebida pede destino e devolução; entregue não se cancela',()=>{
  const app={can:()=>true,session:{tenant:{statuses:[{name:'Cancelada',closed:true}]}}};
  const order={id:'a',number:'ENC-1',title:'T',updated_at:'v',customer_id:'c',payment:{paid_cents:500},items:[{received_qty:1,delivered_qty:0}]};
  const text=cancellationForm(app,order);
  for (const name of ['destination','settlement','method']) assert.match(text,new RegExp(`name="${name}"`));
  assert.doesNotMatch(cancellationForm(app,{...order,items:[{received_qty:1,delivered_qty:1}]}),/Confirmar cancelamento/);
});
test('as entregas ficam a seguir aos artigos',()=>{
  const keys=detailSections({decision:{section_order:['items','payments']}},['items','payments','shipments','history'],{});
  assert.deepEqual(keys.slice(0,3),['items','shipments','payments']);
});
