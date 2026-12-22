import {test} from 'node:test';
import assert from 'node:assert/strict';
import {countPrepared,hasPreparation,preparationDialog,preparationByLocation,preparationLines} from '../src/app/pages/order-preparation.js';
import page from '../src/app/pages/orders.js';

const sample={id:'a',number:'E-7',can_edit:true,delivery_required:false,items:[
  {name:'<Mosaico>',sku:'A<&',qty:40,received_qty:32,delivered_qty:20},
  {name:'Betume',qty:4,received_qty:4,delivered_qty:4},
  {name:'Rodapé',qty:20},
  {name:'Tecido',qty:0.3,received_qty:0.2,delivered_qty:0.1},
  {name:'Confirmar',qty:4,received_qty:3,delivered_qty:4},
  {name:'Medida de precisão desconhecida',qty:0.0004}
]};

test('separa disponível, falta e incoerências por artigo; respeita decimais',()=>{
  const result=preparationLines(sample);
  assert.deepEqual(result.available.map(x=>[x.index,x.amount]),[[0,12],[3,0.1]]);
  assert.deepEqual(result.waiting.map(x=>[x.index,x.amount]),[[0,8],[2,20],[3,0.1]]);
  assert.deepEqual(result.inconsistent.map(x=>x.index),[4,5]);
  assert.equal(hasPreparation(preparationLines({...sample,is_closed:true})),false);
  assert.equal(hasPreparation(preparationLines({...sample,delivery_completed:true})),false);
});

test('mostra lista temporária, sem campos de cliente nem HTML fornecido pelo artigo',()=>{
  const view=preparationDialog({...sample,customer_name:'Nome do Cliente'});
  assert.match(view,/Levantamento/);
  assert.match(view,/Não alteram stock/);
  assert.match(view,/&lt;Mosaico&gt;/);
  assert.match(view,/prep-check-0/);
  assert.doesNotMatch(view,/prep-check-(1|2|4)|Nome do Cliente|<Mosaico>/);
});

test('contador pode avançar e recuar sem persistência',()=>{
  const boxes=[{checked:true},{checked:false}];
  const count={};
  const el={closest:()=>({querySelectorAll:()=>boxes,querySelector:()=>count})};
  countPrepared(null,el);
  assert.equal(count.textContent,'1 / 2 linhas conferidas');
  boxes[0].checked=false;
  countPrepared(null,el);
  assert.equal(count.textContent,'0 / 2 linhas conferidas');
});

test('não abre a lista noutra encomenda, em registo fechado ou sem permissão',()=>{
  let called=0;
  const app={orderDetail:{order:sample},ui:{params:['a']},can:()=>true,pop:()=>called++};
  const open=()=>page.actions['order-preparation'](app,{dataset:{value:'a'}});
  open();
  app.ui.params=['b']; open();
  app.ui.params=['a']; app.orderDetail.order={...sample,is_closed:true}; open();
  app.orderDetail.order=sample; app.can=()=>false; open();
  assert.equal(called,1);
});

test('expõe prazos reais e não promove uma receção sem data',()=>{
  const order={...sample,blocked:true,due_date:'2026-12-24',items:[
    {name:'Cliente recebe antes da mercadoria',supplier_name:'<Fornecedor>',supplier_due:'2026-12-25',qty:5,received_qty:3},
    {name:'Em atraso',supplier_due:'2026-12-20',qty:6},
    {name:'Por definir',supplier_due:'2026-02-31',qty:2},
  ]};
  const text=preparationDialog(order,preparationLines(order),'2026-12-21');
  assert.match(text,/prep-blocked/);
  assert.match(text,/prep-receipt-overdue[\s\S]*prep-receipt-late_for_customer[\s\S]*prep-receipt-unknown/);
  assert.match(text,/&lt;Fornecedor&gt;/);
  assert.doesNotMatch(text,/2026-02-31/);
});


test('a posição interna aparece só nas linhas disponíveis e é apresentada como texto',()=>{
  const order={items:[
    {name:'Peça recebida',qty:3,received_qty:2,delivered_qty:0,storage_position:'A2 <prateleira 3>'},
    {name:'Peça por receber',qty:1,received_qty:0,delivered_qty:0,storage_position:'NÃO MOSTRAR'}
  ]};
  const result=preparationDialog(order);
  assert.match(result,/Localização: A2 &lt;prateleira 3&gt;/);
  assert.doesNotMatch(result,/NÃO MOSTRAR/);
});

test('picking groups nearby location labels in natural order without modifying the line indices',()=>{
  const rows=[{index:0,position:'A10'},{index:1},{index:2,position:'A2'},
    {index:3,position:'a2'},{index:4,position:'  '},{index:5,position:'A1'}];
  assert.deepEqual(preparationByLocation(rows).map(row=>row.index),[5,2,3,0,1,4]);
  assert.deepEqual(rows.map(row=>row.index),[0,1,2,3,4,5]);
  const order={items:rows.map((row,i)=>({name:'Artigo '+i,qty:2,received_qty:1,storage_position:row.position}))};
  const text=preparationDialog(order);
  assert.match(text,/Ordenado pela localização registada/);
  assert.deepEqual([...text.matchAll(/prep-check-(\d)/g)].map(match=>+match[1]),[5,2,3,0,1,4]);
});

test('offers one reversible view control when there are multiple available lines',()=>{
  const line={qty:3,received_qty:2};
  assert.doesNotMatch(preparationDialog({items:[line]}),/preparation-toggle/);
  const text=preparationDialog({items:[line,line]});
  assert.match(text,/data-act="preparation-toggle".*aria-pressed="false"/);
  assert.equal((text.match(/data-preparation-row/g)||[]).length,2);
});
