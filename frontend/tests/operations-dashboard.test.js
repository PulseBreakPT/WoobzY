import {test} from 'node:test';
import assert from 'node:assert/strict';
import home from '../src/app/pages/home.js';

const sample=()=>({
  dashboard:{
    today:'2026-12-21',upcoming:[],next_days:[{date:'2026-12-21',count:0}],
    counts:{late:1,blocked:2,today:0,open:3,total:3,stale:1,no_due:0,unassigned:0,closed_month:0,created_month:3},
    recent:[],by_status:{},by_assignee:[],open_value:12,financial:{open_balance:1200,paid_cents:0}
  },
  ui:{},demo:true,can:()=>true,session:{tenant:{statuses:[],name:'Demonstração'}}
});

test('puts overdue and blocked orders first and keeps agenda and pending work visible',()=>{
  const text=home.view(sample());
  assert.ok(text.indexOf('dashboard-late-count')<text.indexOf('dashboard-open-count'));
  assert.ok(text.indexOf('daily-guidance')<text.indexOf('operations-overview-heading'));
  assert.match(text,/aria-controls="agenda-table"/);
  assert.match(text,/data-value="week"/);
});
test('analysis is collapsed by default and toggles without touching agenda or orders',()=>{
  const app=sample();
  const agenda={date:'2026-12-21',items:[],total:0};
  app.agenda=agenda;
  let renders=0;
  app.render=()=>renders++;
  assert.match(home.view(app),/id="operations-overview" hidden/);
  home.actions['dashboard-overview'](app);
  assert.doesNotMatch(home.view(app),/id="operations-overview" hidden/);
  assert.equal(app.agenda,agenda);
  assert.equal(renders,1);
});

test('shows open value once and keeps payment data out of restricted views',()=>{
  const app=sample();
  const view=home.view(app);
  assert.equal(view.match(/data-testid="dashboard-value"/g)?.length,1);
  assert.ok(view.indexOf('dashboard-value')<view.indexOf('daily-guidance'));
  assert.match(view,/Saldo por receber/);
  app.dashboard.financial=null;
  app.dashboard.open_value=null;
  const limited=home.view(app);
  assert.doesNotMatch(limited,/dashboard-value|Saldo por receber|Total recebido/);
  assert.match(limited,/dashboard-closed_month/);
});

test('team shortcuts open the same open orders as the workload counter',()=>{
  const app=sample();
  app.go=route=>assert.equal(route,'encomendas');
  app.orderFilters={period:'closed',q:'ontem',priority:'high',offset:30};
  home.actions['dashboard-filter'](app,{dataset:{filter:'assignee',value:'member-1'}});
  assert.equal(app.orderFilters.period,'open');
  assert.equal(app.orderFilters.assignee,'member-1');
  assert.equal(app.orderFilters.offset,0);
  assert.equal(app.orderFilters.q,'');
  assert.equal(app.orderFilters.priority,'');
});
