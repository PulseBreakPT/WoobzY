import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fillProgress,progressForm,progressPreview,progressShortcuts,validateProgressDraft} from '../src/app/pages/order-progress-editor.js';

test('shortcuts never infer more than the received quantities or show for invalid data',()=>{
  assert.deepEqual(progressShortcuts(10,6,2),{receive:10,deliver:6});
  assert.deepEqual(progressShortcuts(10,6,6),{receive:10});
  assert.deepEqual(progressShortcuts(10,2,6),{});
  assert.match(progressForm({name:'<Item>',qty:10,received_qty:6,delivered_qty:2},true),/Preencher levantamento do recebido/);
});
test('blocks invalid draft quantities before contacting the API',()=>{
  assert.throws(()=>validateProgressDraft(10,{received_qty:'',delivered_qty:'0'}),/válidas/);
  assert.throws(()=>validateProgressDraft(10,{received_qty:'11',delivered_qty:'0'}),/encomendado/);
  assert.throws(()=>validateProgressDraft(10,{received_qty:'5',delivered_qty:'6'}),/recebido/);
  assert.deepEqual(validateProgressDraft(10,{received_qty:'5.25',delivered_qty:'2.75'}),{received_qty:5.25,delivered_qty:2.75});
});
test('prefilling received quantity does not increase the delivery shortcut',()=>{
  const receive={value:'4',dispatchEvent(){},focus(){}};
  const deliver={value:'2',dispatchEvent(){},focus(){}};
  const fields={received_qty:receive,delivered_qty:deliver};
  const app={orderDetail:{order:{id:'a'}},progressEdit:{id:'a',shortcuts:progressShortcuts(10,4,2)}};
  const act=key=>fillProgress(app,{dataset:{value:key},closest:()=>({elements:{namedItem:name=>fields[name]}})});
  act('receive'); assert.equal(receive.value,'10');
  act('deliver'); assert.equal(deliver.value,'4');
  receive.value='3'; assert.throws(()=>act('deliver'),/Repõe/);
});

test('preview distinguishes this receipt or handoff from the stored totals',()=>{
  const base={received_qty:5.25,delivered_qty:2};
  assert.equal(progressPreview(10,base,{received_qty:'6.75',delivered_qty:'2'},false),'Receção: +1,5.');
  assert.equal(progressPreview(10,base,{received_qty:'5.25',delivered_qty:'3.5'},true),'Levantamento: +1,5.');
  assert.equal(progressPreview(10,base,{received_qty:'4.75',delivered_qty:'2'},false),'Correção de totais. Receção: −0,5.');
  assert.equal(progressPreview(10,base,{received_qty:'5.25',delivered_qty:'2'},false),'Nenhuma alteração às quantidades.');
  assert.match(progressPreview(10,base,{received_qty:'',delivered_qty:'2'},false),/Confere/);
  assert.match(progressPreview(10,base,{received_qty:'3',delivered_qty:'4'},false),/Confere/);
});

test('preview and form respect quantities already returned while allowing valid corrections',()=>{
  const base={received_qty:9,delivered_qty:6};
  const corrected={received_qty:'8',delivered_qty:'2'};
  assert.match(progressPreview(10,base,corrected,false,3),/3 unidades devolvidas/);
  assert.throws(()=>validateProgressDraft(10,corrected,3),/3 unidades devolvidas/);
  assert.equal(validateProgressDraft(10,{...corrected,delivered_qty:'3'},3).delivered_qty,3);
  assert.match(progressForm({qty:10,...base,returned_qty:3},false),/min="3"/);
  assert.match(progressForm({qty:10,...base,returned_qty:3},false),/Devoluções já registadas/);
  assert.doesNotMatch(progressForm({qty:10,...base},false),/Devoluções já registadas/);
});
