import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changeLineFilter,filterOrderLines,lineFilterBar} from '../src/app/pages/order-line-filter.js';
import {preparationLines} from '../src/app/pages/order-preparation.js';

const order={id:'a',items:[{qty:10,received_qty:7,delivered_qty:2},{qty:4,received_qty:4,delivered_qty:4},{qty:3,received_qty:1,delivered_qty:2},{qty:2}]};
const summary=(order,selection)=>filterOrderLines(order,preparationLines(order),selection);
test('filters by recorded quantities while preserving the original index of each line',()=>{
  const ready=summary(order,{id:'a',filter:'available'});
  const waiting=summary(order,{id:'a',filter:'waiting'});
  assert.deepEqual(ready.rows.map(x=>x.index),[0]);
  assert.deepEqual(waiting.rows.map(x=>x.index),[0,3]);
  assert.deepEqual(ready.counts,{all:4,available:1,waiting:2,inconsistent:1});
  assert.match(lineFilterBar(order,ready),/aria-pressed="true" data-testid="order-line-filter-available"/);
  assert.match(lineFilterBar(order,ready),/1 de 4 linhas/);
});
test('does not carry a filter over to a different or closed order',()=>{
  const selection={id:'a',filter:'available'};
  assert.equal(summary({...order,id:'b'},selection).active,'all');
  const closed=summary({...order,is_closed:true},selection);
  assert.equal(closed.active,'all');
  assert.equal(closed.show,false);
  assert.equal(closed.rows.length,4);
});
test('reads only the current order when applying a supported filter',()=>{
  let renders=0;
  const app={orderDetail:{order},ui:{params:['a']},render:()=>renders++};
  for (const [id,value] of [['z','waiting'],['a','constructor'],['a','waiting']]) changeLineFilter(app,{dataset:{id,value}});
  assert.equal(renders,1);
  assert.deepEqual(app.orderLineFilter,{id:'a',filter:'waiting'});
});
