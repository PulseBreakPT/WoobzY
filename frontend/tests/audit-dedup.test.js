import {test} from 'node:test';
import assert from 'node:assert/strict';
import {submittedPeriod} from '../src/app/pages/order-list.js';
import {wizardOwner, warnings} from '../src/app/pages/order-wizard-model.js';
import {wizardView} from '../src/app/pages/order-wizard-views.js';
import home from '../src/app/pages/home.js';
import {orderDecision} from '../src/app/pages/order-decision.js';

const makeWizard = (draft={},canAssign=true,auto=true) => ({
  clock:{date:'2026-12-21'},session:{user:{name:'Patrícia'},tenant:{fields:{items:true},statuses:[],operational_rules:{auto_assign:auto}}},
  member:id=>id==='a'?{name:'Rita'}:undefined,status:()=>({name:'Registada'}),priority:()=>({name:'Normal'}),
  orderWizard:{step:3,draft:{title:'Pedido teste',items:[],custom:{},due_date:'2026-12-22',customer_id:'c',...draft},
    customers:[{id:'c',name:'Cliente A'}],assistance:{can_assign:canAssign,members:[],duplicates:[]},suppliers:[]}
});

test('preview agrees with server: automatic on creation, explicit or preserved on editing',()=>{
  assert.equal(wizardOwner(makeWizard()),'A atribuir automaticamente ao guardar');
  assert.equal(wizardOwner(makeWizard({assignee_id:'a'})),'Rita');
  assert.equal(wizardOwner(makeWizard({id:'o',assignee_id:'a'},false)),'Rita');
  assert.equal(wizardOwner(makeWizard({id:'o'},false)),'Por atribuir');
  assert.equal(wizardOwner(makeWizard({id:'o'})),'Patrícia');
  assert.equal(wizardOwner(makeWizard({},true,false)),'Patrícia');
  assert.equal(warnings(makeWizard()).some(([,title])=>title==='Sem responsável'),false);
});
test('review does not repeat the sidebar and retains the actual create action',()=>{
  const text=wizardView(makeWizard());
  assert.doesNotMatch(text,/data-testid="wizard-summary"/);
  assert.match(text,/data-testid="wizard-review"/);
  assert.match(text,/A atribuir automaticamente ao guardar/);
  assert.match(text,/Criar encomenda/);
  assert.equal((text.match(/Pedido teste/g)||[]).length,1);
});
test('quick filters survive search; additional situations can override or clear',()=>{
  assert.equal(submittedPeriod('today',''),'today');
  assert.equal(submittedPeriod('late','pending'),'pending');
  assert.equal(submittedPeriod('week',''),'');
});
test('explicit block and evidence do not repeat already displayed reasons',()=>{
  const data={focus:{title:'Tratar bloqueio',reason:'Local por confirmar'},blockers:['Local por confirmar','Reserva pendente'],justification:['reserva pendente','Data prometida']};
  const text=orderDecision({decision:data},'',true,{skipStates:true});
  assert.doesNotMatch(text,/Local por confirmar/);
  assert.equal((text.match(/Reserva pendente/gi)||[]).length,1);
  assert.match(text,/Data prometida/);
});
test('dashboard keeps today in Agenda and unassigned count in the action queue only',()=>{
  const app={dashboard:{today:'2026-12-21',upcoming:[],next_days:[{date:'2026-12-21',count:3}],
    counts:{late:1,blocked:1,open:4,total:4,unassigned:2,closed_month:0,created_month:4},recent:[],
    by_status:{},by_assignee:[{assignee_id:null,name:'Sem responsável',open:2,late:1}],open_value:0},
    ui:{dashboardOverview:true},demo:true,can:()=>true,session:{tenant:{statuses:[],name:'Demo'}}};
  const text=home.view(app);
  assert.doesNotMatch(text,/dashboard-today-count|status-summary-open|workload-unassigned/);
  assert.match(text,/deadline-day-2026-12-21/);
  assert.match(text,/guidance-unassigned/);
  assert.match(text,/1 em atraso/);
});
