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


test('cargos personalizados e gestão de pessoas respeitam os controlos administrativos',()=>{
  const app=makeApp(['order:read','team:manage']);
  app.demo=true; app.session={tenant:{locations:[]}};
  app.teamData.roles=[{key:'member',label:'Colaborador'},{key:'r1',label:'Balcão'}];
  app.teamData.custom_roles=[{id:'r1',name:'Balcão',permissions:['order:read']}];
  app.teamData.members[0].role_label='Balcão';app.teamData.members[0].role_key='r1';app.teamData.unassigned_open_orders=2;
  const html=team.view(app);
  for(const marker of ['role-new','role-edit','role-delete','team-invite','team-unassigned','member-remove','team-delete']) assert.ok(html.includes('data-act="'+marker+'"'),marker);
  assert.match(html,/2 encomendas sem responsável/);assert.match(html,/Balcão/);
  team.actions['team-unassigned'](app);assert.deepEqual(app.orderFilters,{assignee:'none',period:'open',sort:'due',offset:0});
  app.can=()=>false;
  assert.doesNotMatch(team.view(app),/role-new|role-edit|role-delete|team-invite|member-remove|team-unassigned/);
});
