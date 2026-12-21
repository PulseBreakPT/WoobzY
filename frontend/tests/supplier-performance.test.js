import {test} from 'node:test';
import assert from 'node:assert/strict';
import catalog,{supplierPerformance} from '../src/app/pages/catalog.js';

function app(perms) {
  const items=[{id:'one',name:'<Parceiro>'}];
  return {can:key=>perms.includes(key),session:{tenant:{}},catalog:{fornecedores:{q:'',offset:0,items,total:1},clientes:{q:'',offset:0,items,total:1}}};
}

test('desempenho do fornecedor disponível no diretório sem permissão de escrita',()=>{
  const read=app(['catalog:read']);
  const view=catalog.fornecedores.view(read);
  assert.match(view,/supplier-performance-one/);
  assert.match(view,/aria-label="Desempenho de &lt;Parceiro&gt;"/);
  assert.doesNotMatch(view,/data-act="catalog-new"/);
  assert.doesNotMatch(catalog.clientes.view(read),/supplier-performance-one/);
});

test('mostra amostras distintas, não confunde ausência de prazo com 0%',()=>{
  const html=supplierPerformance('<E>',{lead_sample:5,lead_days_total:23,lead_median_days:4,sample:3,late:1,limited:true});
  assert.match(html,/&lt;E&gt;|&lt;E>/);
  assert.match(html,/2 de 3/);
  assert.match(html,/66,7%/);
  assert.match(html,/5 receções completas/);
  assert.match(html,/1 000 encomendas/);
  const empty=supplierPerformance('E',{lead_sample:0,sample:0,late:0});
  assert.match(empty,/Sem prazo registado/);
  assert.doesNotMatch(empty,/0%|NaN/);
});


test('pontualidade mostra quantas linhas recebidas tinham prazo do fornecedor',()=>{
  const base={lead_sample:5,lead_days_total:23,lead_median_days:4,sample:1,late:0};
  assert.match(supplierPerformance('E',{...base,complete_dated_lines:5}),/1 de 5 linhas recebidas com prazo registado/);
  assert.match(supplierPerformance('E',{...base,sample:0,complete_dated_lines:5}),/0 de 5 linhas recebidas com prazo registado/);
  assert.doesNotMatch(supplierPerformance('E',base),/Cobertura dos prazos/);
});
