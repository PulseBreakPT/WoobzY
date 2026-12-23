import test from 'node:test';
import assert from 'node:assert/strict';
import {canCreateAnother,initialDraft} from '../src/app/pages/order-wizard-model.js';
import {wizardRows} from '../src/app/pages/order-item-table.js';
import {wizardView} from '../src/app/pages/order-wizard-views.js';

const tenant={fields:{items:true},statuses:[{id:'open',name:'Nova'}],priorities:[{id:'p',name:'Normal'}]};
const fixture=()=> ({
  session:{tenant,user:{name:'Gestor'}},clock:{date:'2026-12-21'},
  can:key=>key==='order:create',status:()=>tenant.statuses[0],priority:()=>tenant.priorities[0],
  orderWizard:{quote:false,rows:wizardRows(),products:[],draft:{title:'Novo',items:[],custom:{}},customers:[],suppliers:[],assistance:{can_assign:false,duplicates:[]}}
});

test('second submit action is restricted to authorised creation',()=>{
  const app=fixture(), w=app.orderWizard;
  assert.equal(canCreateAnother(w,true),true);
  assert.equal(canCreateAnother({...w,quote:true},true),false);
  assert.equal(canCreateAnother({...w,draft:{id:'existing'}},true),false);
  assert.equal(canCreateAnother(w,false),false);
  assert.doesNotMatch(wizardView(app),/order-save-another/);
  w.step=3;
  assert.match(wizardView(app),/data-testid="order-save-another"[\s\S]+data-testid="order-save-submit"/);
  assert.doesNotMatch(wizardView({...app,can:()=>false}),/order-save-another/);
});

test('a fresh draft has no previous customer, items or observations',()=>{
  const draft=initialDraft(fixture(),{});
  assert.equal(draft.title,'');
  assert.equal(draft.customer_id,'');
  assert.equal(draft.notes,'');
  assert.deepEqual(draft.items,[]);
  assert.equal(draft.id,undefined);
});
