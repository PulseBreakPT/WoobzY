import test from 'node:test';
import assert from 'node:assert/strict';
const {dealFor, priceFor} = await import('../src/app/pricing.js');
const {rowIssue} = await import('../src/app/pages/order-item-table.js');
const {splitPlan, checkState} = await import('../src/app/pages/order-client.js');
const {timelineList} = await import('../src/app/pages/customer-tools.js');
const {canPage, nav} = await import('../src/app/shell.js');

test('o cliente paga o preço mais baixo a que tem direito: tabela, preço combinado ou promoção',() => {
  const groups = [{id:'g',name:'Revenda',discount_pct:10,prices:[{product_id:'b',price:4}]}];
  const today = '2026-12-23', price = (id, customer, extra = {}) => priceFor({id,price:10,...extra},1,today,dealFor(customer,groups)).price;
  assert.equal(price('a',null),10);
  assert.equal(price('a',{price_group:'g'}),9);
  assert.equal(price('b',{price_group:'g'}),4);
  assert.equal(price('a',{price_group:'g',prices:[{product_id:'a',price:7.5}]}),7.5);
  assert.equal(price('a',{price_group:'g'},{promotions:[{name:'Hoje',price:6,from:null,to:null}]}),6);
});
test('um artigo por medida não avança sem as respostas obrigatórias',() => {
  const row = {key:'1',name:'Placa',ean13:'5601234567892',product_id:'p',qty:'1',unit_price:'5',questions:[{label:'Texto',type:'text',required:true},{label:'Cor',type:'text',required:false}],details:[]};
  assert.equal(rowIssue(row)?.ask,'Texto');
  assert.equal(rowIssue({...row,details:[{label:'Texto',value:'Ana'}]})?.ask,undefined);
});
test('as prestações somam sempre o total e respeitam o fim do mês',() => {
  const parts = splitPlan(10000,3,'2027-01-31');
  assert.deepEqual(parts.map(p => p.due),['2027-01-31','2027-02-28','2027-03-31']);
  assert.deepEqual(parts.map(p => p.amount_cents),[3334,3333,3333]);
});
test('a conferência diz o que falta em cada linha',() => {
  assert.deepEqual(checkState([{line_id:'a',qty:3},{line_id:'b',qty:1}],{a:{qty:1}}).map(r => r.left),[2,1]);
});
test('a cronologia filtra por tipo e escapa o que o cliente escreveu',() => {
  const items = [{at:'2026-12-20T10:00:00+00:00',kind:'order',title:'<b>x</b>',detail:'',link:'encomendas/1'},{at:'2026-11-02T10:00:00+00:00',kind:'payment',title:'Pagamento',detail:'',link:null}];
  assert.match(timelineList(items),/&lt;b&gt;x/);
  assert.doesNotMatch(timelineList(items,'money'),/encomendas\/1/);
});
test('pedidos e seguimento só abrem a quem vê encomendas',() => {
  const who = permissions => ({can:p => permissions.includes(p),session:{user:{custom_role_id:'x'},permissions}});
  for (const key of ['pedidos','seguimento']) { assert.equal(nav[key].length,2); assert.equal(canPage(who([]),key),false); assert.equal(canPage(who(['order:read']),key),true); }
});
