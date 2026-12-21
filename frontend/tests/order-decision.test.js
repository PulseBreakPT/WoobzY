import test from 'node:test';
import assert from 'node:assert/strict';
import {decisionPriority, decisionSummary, orderDecision} from '../src/app/pages/order-decision.js';
import {completionFromDraft, completionRequired} from '../src/app/pages/order-wizard-model.js';
import {orderDetail} from '../src/app/pages/order-detail.js';
import {orderList} from '../src/app/pages/order-list.js';
import {guidance} from '../src/app/pages/dashboard-guidance.js';

const decision = {
  next_action:'Rever <prazo>', reason:'Fornecedor atrasado', priority_score:82,
  if_ignored:'O prazo pode falhar', factors:{overdue:30, blocked:0},
  dimensions:{operational:'Confirmada',logistics:'partial_receipt',finance:'paid',risk:'high',block:'third_party'},
  blockers:[{kind:'supplier_late',item:'Peça <A>'}]
};
const order = { id:'test', title:'Encomenda', number:'E01', total:150, decision,
  items:[{name:'Peça',qty:100,received_qty:70,delivered_qty:40,unit_price:1.5}] };
const app = {
  session:{tenant:{custom_fields:[], module_flags:{}, priorities:[],statuses:[]}}, demo:true,
  clock:{date:'2026-12-21'}, can:()=>false, priority:()=>null, status:()=>null,
  members:[], ui:{}, orderDetail:{order,events:[],documents:[]},
  orderList:{items:[order],total:1,counts:{all:1}}
};

test('separa prioridade automática, estados independentes, bloqueios e impacto na ficha',()=>{
  const output = orderDecision(order);
  assert.match(output,/Próxima ação/);
  assert.match(output,/Rever &lt;prazo&gt;/);
  assert.match(output,/Crítica · 82\/100/);
  for (const value of ['Confirmada','Receção parcial','Pago','Elevado','Depende de terceiros']) assert.ok(output.includes(value));
  assert.match(output,/Fornecedor atrasado: Peça &lt;A&gt;/);
  assert.match(output,/Se ninguém agir:<\/strong> O prazo pode falhar/);
  assert.match(output,/\+30 pontos/);
  assert.doesNotMatch(output,/partial_receipt|>Bloqueio<\/dt><dd>\+0 pontos|<prazo>/);
});
test('não calcula nem apresenta níveis quando a API anterior não enviou pontuação',()=>{
  const old = {operational:{level:'high',reason:'Risco existente',action:'Rever prazo'},items:[]};
  assert.equal(orderDecision(old),'');
  assert.equal(decisionSummary(old),null);
  for (const invalid of [-1,101,null,undefined,'84',NaN]) assert.equal(decisionPriority({priority_score:invalid}),null);
  for (const [score,label] of [[0,'Normal'],[20,'A acompanhar'],[40,'Atenção'],[60,'Muito urgente'],[80,'Crítica']])
    assert.equal(decisionPriority({priority_score:score}).label,label);
  assert.doesNotMatch(orderDecision({...order,is_closed:true}),/82\/100|Se ninguém agir/);
});
test('reutiliza a mesma recomendação na lista, ficha e painel e calcula saldos por artigo',()=>{
  const list = orderList(app,{period:'',sort:'due',offset:0});
  assert.match(list,/next-action-test/);
  const detail = orderDetail(app);
  assert.match(detail,/<dt>Disponível<\/dt><dd>30<\/dd>/);
  assert.match(detail,/<dt>Por receber<\/dt><dd>30<\/dd>/);
  assert.match(detail,/<dt>Por entregar<\/dt><dd>60<\/dd>/);
  const dashboard = guidance(app,{counts:{total:1},risk_orders:[{...order,action:'Texto antigo'}]});
  for (const output of [list,detail,dashboard]) assert.match(output,/Rever &lt;prazo&gt;/);
  assert.doesNotMatch(dashboard,/Texto antigo/);
});
test('conclusão com artigos depende exclusivamente de quantidades já registadas',()=>{
  assert.equal(completionFromDraft({items:[],delivery_completed:true}),true);
  assert.equal(completionFromDraft({items:[{qty:1,delivered_qty:1}],delivery_completed:true}),false);
  assert.equal(completionFromDraft({id:'o',items:[{qty:1,delivered_qty:1},{qty:2,delivered_qty:1}],delivery_completed:true}),false);
  assert.equal(completionFromDraft({id:'o',items:[{qty:1,delivered_qty:1}],delivery_completed:false}),true);
  assert.equal(completionRequired({closed:true,requires_delivery:true,name:'Conclusão personalizada'}),true);
  assert.equal(completionRequired({closed:true,name:'Cancelada'}),false);
});
