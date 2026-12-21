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
