import test from 'node:test';
import assert from 'node:assert/strict';
import {opportunityRows,parseOpportunityPlan} from '../src/opportunities.js';
const planned={id:'fic-um',topic:'Exemplo sintético',category:'Setor fictício',orderDate:'2027-04-05',deliveryDate:'2027-04-19',documentDate:'2027-04-19',week:16,status:'planned',page:1};
const review={...planned,id:'fic-dois',deliveryDate:null,documentDate:'2026-04-12',status:'review'};
const raw=entries=>JSON.stringify({version:1,year:2027,entries});
test('Plano valida duplicados, datas impossíveis, limites e anomalias da fonte',()=>{
  const plan=parseOpportunityPlan(raw([planned,review]));
  assert.equal(plan.entries[1].deliveryDate,null);
  assert.throws(()=>parseOpportunityPlan(raw([planned,planned])),/inválidos/);
  assert.throws(()=>parseOpportunityPlan(raw([{...planned,deliveryDate:'2027-04-31'}])),/inválidos/);
  assert.throws(()=>parseOpportunityPlan(raw([{...planned,deliveryDate:'2027-04-01'}])),/inválidos/);
  assert.throws(()=>parseOpportunityPlan(raw([{...review,deliveryDate:'2027-04-19'}])),/inválidos/);
  assert.throws(()=>parseOpportunityPlan('não é um JSON'),/JSON/);
});
test('Encomendas e entregas usam datas distintas; alertas excluem datas a confirmar e estados concluídos',()=>{
  const plan=parseOpportunityPlan(raw([planned,review]));
  const show=(filters,marks={})=>opportunityRows(plan,filters,marks,'2027-04-06').map(x=>x.id);
  assert.deepEqual(show({basis:'orderDate',month:'2027-04',query:'sintetico exemplo'}),['fic-um','fic-dois']);
  assert.deepEqual(show({basis:'deliveryDate',month:'2027-04'}),['fic-um']);
  assert.deepEqual(show({state:'late'}),['fic-um']);
  assert.deepEqual(show({state:'review'}),['fic-dois']);
  assert.deepEqual(show({state:'late'},{'fic-um':'ordered'}),[]);
});
