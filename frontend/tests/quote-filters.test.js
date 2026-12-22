import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteList,commercialActions,commercialForms} from '../src/app/pages/commercial.js';

test('quotes show the selected state, search and scoped count without write access',()=>{
  const app={can:()=>false,quoteList:{items:[],total:0},quoteFilters:{q:'teste',state:'converted'}};
  const rendered=quoteList(app);
  assert.match(rendered,/aria-pressed="true" data-testid="quote-state-converted"/);
  assert.match(rendered,/0 orçamentos/);
  assert.match(rendered,/Limpar filtros/);
  assert.doesNotMatch(rendered,/quote-new/);
});

test('filter and search preserve each other and reset pagination',()=>{
  let refresh=0;
  const app={ui:{params:['orcamentos']},quoteFilters:{q:'Mesa',offset:30},reload(){refresh++;}};
  commercialActions['quote-state'](app,{dataset:{value:'draft'}});
  assert.deepEqual(app.quoteFilters,{q:'Mesa',state:'draft',offset:0});
  commercialForms['quote-search'](app,null,{q:'Madeira'});
  assert.deepEqual(app.quoteFilters,{q:'Madeira',state:'draft',offset:0});
  commercialActions['quote-state'](app,{dataset:{value:'unknown'}});
  assert.equal(refresh,2);
  commercialActions['quote-reset'](app);
  assert.deepEqual(app.quoteFilters,{});
});

test('validade expirada tem filtro e revisão em vez de conversão',async()=>{
  const {quoteDetail}=await import('../src/app/pages/commercial.js');
  const app={can:()=>true,quoteFilters:{state:'expired'},quoteList:{items:[],total:0},
    quoteDetail:{id:'q',can_edit:true,state:'draft',validity_expired:true,valid_until:'2026-12-01',due_date:'2027-01-10',items:[],total:100}};
  assert.match(quoteList(app),/aria-pressed="true" data-testid="quote-state-expired"/);
  const markup=quoteDetail(app);
  assert.match(markup,/Rever validade/);
  assert.match(markup,/01\/12\/2026/);
  assert.match(markup,/10\/01\/2027/);
  assert.doesNotMatch(markup,/data-act="quote-convert"/);
});

test('expiring view shows validity explicitly, keeps search, and resets pagination',()=>{
  const app={can:()=>true,ui:{params:['orcamentos']},quoteFilters:{q:'Obra',offset:30},reload(){},
    quoteList:{total:1,items:[{id:'q',number:'ORC-1',title:'Obra',state:'draft',valid_until:'2026-12-29',due_date:'2027-01-10'}]}};
  commercialActions['quote-state'](app,{dataset:{value:'expiring'}});
  assert.deepEqual(app.quoteFilters,{q:'Obra',state:'expiring',offset:0});
  assert.match(quoteList(app),/aria-pressed="true" data-testid="quote-state-expiring"/);
  assert.match(quoteList(app),/Válido até 29\/12\/2026/);
  assert.doesNotMatch(quoteList(app),/10\/01\/2027/);
});

test('offers a queue and a direct validity action without requiring a date to convert',async()=>{
  const {quoteDetail}=await import('../src/app/pages/commercial.js');
  const app={can:()=>true,ui:{params:['orcamentos']},quoteFilters:{q:'Obra',offset:30},reload(){},
    quoteList:{total:0,items:[]},quoteDetail:{id:'q',can_edit:true,state:'draft',items:[],total:100}};
  commercialActions['quote-state'](app,{dataset:{value:'no_validity'}});
  assert.deepEqual(app.quoteFilters,{q:'Obra',state:'no_validity',offset:0});
  assert.match(quoteList(app),/aria-pressed="true" data-testid="quote-state-no_validity"/);
  assert.match(quoteDetail(app),/Definir validade/);
  assert.match(quoteDetail(app),/data-act="quote-convert"/);
  app.quoteDetail.valid_until='2026-12-29';
  assert.doesNotMatch(quoteDetail(app),/Definir validade/);
});

test('quote detail rounds the line subtotal in decimal cents',async()=>{
  const {quoteDetail}=await import('../src/app/pages/commercial.js');
  const text=quoteDetail({quoteDetail:{id:'q',number:'ORC-1',total:.06,state:'draft',items:[{name:'Material à medida',qty:.011,unit_price:5}]}});
  assert.match(text,/<strong>0,06/);
  assert.doesNotMatch(text,/<strong>0,05/);
});
