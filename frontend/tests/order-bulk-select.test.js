import test from 'node:test';
import assert from 'node:assert/strict';
import {advancedActions,bulkCandidates,bulkSelection} from '../src/app/pages/advanced.js';

const row=(id,extra={})=>({id,number:'N-'+id,title:'Teste '+id,updated_at:'original',can_edit:true,...extra});
const list={items:[row('a'),row('b'),row('cancelled',{cancellation:{}}),row('locked',{can_edit:false})]};
const sample=(can=true)=>({can:()=>can,ui:{page:'encomendas'},orderList:list,
  session:{tenant:{statuses:[{id:'working',name:'Em preparação'}]}},pop(title,body){this.body=body;}});

test('bulk edit selects only eligible orders on the current page and captures original version',()=>{
  const candidates=bulkCandidates(list);
  assert.deepEqual(candidates.map(o=>o.id),['a','b']);
  assert.deepEqual(bulkSelection(candidates,{order_1:'on',order_9:'on'}),[{id:'b',version:'original'}]);
  const app=sample();
  advancedActions['order-bulk'](app);
  assert.match(app.body,/Selecionar esta página/);
  assert.match(app.body,/Desmarcar todas/);
  assert.doesNotMatch(app.body,/Teste cancelled|Teste locked/);
  const readonly=sample(false);
  advancedActions['order-bulk'](readonly);
  assert.equal(readonly.body,undefined);
});

test('bulk mark changes only the scoped checkboxes without submitting',()=>{
  const app=sample();advancedActions['order-bulk'](app);
  let changes=0;
  const inputs=[{checked:false,dispatchEvent(){changes++;}},{checked:true,dispatchEvent(){changes++;}}];
  const control={dataset:{value:'yes'},closest:id=>id==='#bulk-save'?{querySelectorAll:()=>inputs}:null};
  advancedActions['bulk-mark'](app,control);
  assert.deepEqual(inputs.map(i=>i.checked),[true,true]);
  assert.equal(changes,1);
  control.dataset.value='no';
  advancedActions['bulk-mark'](app,control);
  assert.deepEqual(inputs.map(i=>i.checked),[false,false]);
  assert.equal(changes,3);
});
