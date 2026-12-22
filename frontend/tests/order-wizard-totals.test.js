import {test} from 'node:test';
import assert from 'node:assert/strict';
import {totals} from '../src/app/pages/order-wizard-model.js';

test('meio cêntimo sobe, inclusive quando a multiplicação binária arredondava para baixo',()=>{
  assert.equal(totals({items:[{qty:'0.125',unit_price:'80.60'}]}).value,10.08);
  assert.equal(totals({total:'10.075'}).value,10.08);
  assert.equal(totals({items:[{qty:'0.124999',unit_price:'80.60'}]}).value,10.07);
});

test('soma as linhas antes de arredondar e aceita notação exponencial',()=>{
  const item={qty:'1e-3',unit_price:'5'};
  assert.deepEqual(totals({items:[item,item]}),{lines:2,quantity:.002,value:.01,valid:true});
  assert.equal(totals({items:[{qty:'1e3',unit_price:'0.01'}]}).value,10);
});

test('valida o mesmo limite, aplicado ao total arredondado, e rejeita dados inválidos',()=>{
  assert.equal(totals({total:10_000_000_000.004}).valid,true);
  assert.equal(totals({total:10_000_000_000.006}).valid,false);
  assert.equal(totals({total:Infinity}).valid,false);
  assert.equal(totals({items:[{qty:10,unit_price:-1}]}).valid,false);
  assert.equal(totals({total:''}).value,0);
});

test('displayed line subtotals use exact decimal rounding and explain aggregation differences',async()=>{
  const {lineSubtotal,lineRoundingNote}=await import('../src/app/pages/order-wizard-model.js');
  const row={qty:.011,unit_price:5};
  assert.match(lineSubtotal(row),/^0,06/);
  assert.match(lineRoundingNote([row,row]),/total é arredondado depois de somar/);
  assert.equal(lineRoundingNote([row]),'');
  assert.equal(lineRoundingNote([{qty:1,unit_price:2},{qty:3,unit_price:4}]),'');
});

test('edição de artigos usa o mesmo subtotal decimal da revisão', async()=>{
  const {itemRow}=await import('../src/app/pages/order-wizard-views.js');
  const app={orderWizard:{products:[],suppliers:[]}};
  const row=itemRow(app,{name:'Artigo',qty:0.011,unit_price:5},0);
  assert.match(row,/data-testid="wizard-line-total-0">0,06/);
});
