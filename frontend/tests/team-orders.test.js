import test from 'node:test';
import assert from 'node:assert/strict';
import team from '../src/app/pages/team.js';
import {removeFilter} from '../src/app/pages/order-list.js';

const makeApp=(keys)=>({can:key=>keys.includes(key),ui:{page:'equipa'},
  teamData:{members:[{user_id:'u1',name:'Joana',email:'j@example.test',role:'member',team_id:'t1'}],teams:[{id:'t1',name:'Receção'}]},
  team:()=>({name:'Receção'}),orderParty:{key:'customer',id:'old'},go(route){this.route=route;}});

test('team directory links accepted people and teams without inviting or editing',()=>{
  const app=makeApp(['order:read']);
  const html=team.view(app);
  assert.match(html,/Ver encomendas abertas de Joana/);
  assert.match(html,/Ver encomendas abertas de Receção/);
  assert.doesNotMatch(html,/data-act="member-edit"/);
  assert.doesNotMatch(team.view(makeApp([])),/data-act="team-orders"/);
});

test('team and person shortcuts scoped to open orders, clearing previous customer and paging',()=>{
  const app=makeApp(['order:read']);
  const run=dataset=>team.actions['team-orders'](app,{dataset});
  run({value:'team',id:'t1'});
  assert.equal(app.route,'encomendas');
  assert.deepEqual(app.orderFilters,{team:'t1',period:'open',sort:'due',offset:0});
  assert.equal(app.orderParty,undefined);
  assert.equal(removeFilter(app.orderFilters,'team').team,'');
  run({value:'assignee',id:'u1'});
  assert.deepEqual(app.orderFilters,{assignee:'u1',period:'open',sort:'due',offset:0});
  run({value:'team',id:'unknown'});
  assert.equal(app.orderFilters.assignee,'u1');
});

test('shows only server-provided counts for orders visible to the caller',()=>{
  const app=makeApp(['order:read']);
  app.teamData.members[0].open_orders=3;
  app.teamData.teams[0].open_orders=0;
  let html=team.view(app);
  assert.match(html,/3 encomendas abertas/);
  assert.match(html,/0 encomendas abertas/);
  assert.match(html,/Contagens limitadas às encomendas a que tens acesso/);
  app.can=()=>false;
  html=team.view(app);
  assert.doesNotMatch(html,/3 encomendas abertas|0 encomendas abertas|Contagens limitadas/);
  assert.doesNotMatch(team.view(makeApp(['order:read'])),/0 encomendas abertas/);
});
