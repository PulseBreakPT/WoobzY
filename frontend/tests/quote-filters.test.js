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
