import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PLAN_ART, PREVIOUS_ART, PLAN_COUNT, PLAN_SECTIONS, PLAN_ZOOM, planResults, planSection, project, selection, selectLocation} from '../src/faro-plan.js';
import {content, shell} from '../src/views.js';
import {createState, startDay, ZONES} from '../src/model.js';

const clock={date:'2026-12-19',time:'09:45'};
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const records=PLAN_SECTIONS.flatMap(section=>section.points);
const codes=q=>planResults(q).map(point=>point.code);
const makeState=()=>{
  const state=createState();
  startDay(state,clock.date);
  return state;
};

test('Os códigos da planta são únicos, pesquisáveis e ficam dentro das respetivas áreas',()=>{
  assert.equal(PLAN_SECTIONS.length,30);
  assert.equal(new Set(PLAN_SECTIONS.map(s=>s.id)).size,30);
  assert.equal(records.length,621);
  assert.equal(PLAN_COUNT,records.length);
  assert.equal(planSection('Topo').points.length,32);
  assert.equal(new Set(records.map(p=>p.code)).size,621);
  for (const point of records) {
    const {x,y,section,position,code}=point;
    assert.deepEqual(codes(code),[code]);
    assert.ok(position.every(v=>v>0 && v<1));
    assert.deepEqual(position,project(x,y));
    if (section==='Topo') continue;
    const inside=([a,b,w,h])=>x>=a&&x<=a+w&&y>=b&&y<=b+h;
    assert.ok(planSection(section).blocks.some(inside),code);
  }
  assert.ok(read(PLAN_ART).includes('matrix(1 .46 -1 .46 500 90)'));
  assert.doesNotMatch(PLAN_SECTIONS.map(s=>s.name).join(' '),/cofre|armazém|técnic|arquivo/i);
});

test('Pesquisa de produto, código, topo e secção sem depender de acentos ou de espaços',()=>{
  assert.deepEqual(codes('SiLiCoNe'),['PT 41','PT 42','PT 43']);
  assert.deepEqual(codes('  pt-41 '),['PT 41']);
  assert.deepEqual(codes('wc12'),['WC 12']);
  assert.deepEqual(codes('p/j4'),['P/J 4']);
  assert.deepEqual(codes('topo-33'),['Topo 33']);
  assert.deepEqual(codes('t33'),['Topo 33']);
  assert.equal(planResults('eletricidade')[0].name,'Eletricidade');
  assert.equal(planResults('lampadas')[0].label,'Lâmpadas');
  assert.equal(planResults('PT')[0].id,'PT');
  assert.deepEqual(codes('JE'),['JE 10','JE 11','JE 42']);
  assert.deepEqual(codes('E261'),['E 261']);
  for (const q of ['F42','Topo 12','PT 52','E26','sem correspondência']) assert.deepEqual(codes(q),[]);
});

test('A seleção centra a planta e valida se o código pertence à secção antes de alterar o estado',()=>{
  const plan={zoom:0,query:'silicone'};
  assert.ok(selectLocation(plan,'PT','PT 41'));
  assert.equal(selection(plan).point.label,'Silicones e pistolas de silicone');
  assert.deepEqual(plan.next,project(702,132));
  assert.equal(PLAN_ZOOM[plan.zoom],3.25);
  const old=structuredClone(plan);
  assert.equal(selectLocation(plan,'PT','F 1'),false);
  assert.equal(selectLocation(plan,'inexistente'),false);
  assert.deepEqual(plan,old);
  assert.ok(selectLocation(plan,'WC'));
  assert.equal(plan.code,'');
  assert.equal(plan.query,'');
  assert.equal(planResults('',plan.section).length,48);
  assert.equal(planResults('','CC').length,30);
});

test('O painel mantém os dois desenhos anteriores, os cinco filtros e o acesso ao novo mapa',()=>{
  const state=makeState();
  const ui={page:'inicio',date:clock.date,clock,chart:'iso'};
  const home=shell(state,ui,content(state,ui));
  assert.match(home,/href="#planta"/);
  assert.ok(home.includes(PLAN_ART));
  assert.match(home,/Explorar planta/);
  assert.equal((home.match(/class="zone z\d"/g)||[]).length,ZONES.length);
  assert.equal((home.match(/class="location-pin /g)||[]).length,2);
  assert.match(content(state,{...ui,chart:'map'}),/class="shop">\s*<img src="assets\/loja.svg"/);
  assert.match(content(state,{...ui,chart:'faro'}),/faro-planta-publica.webp/);
  const worker=read('sw.js');
  for(const path of [PLAN_ART,PREVIOUS_ART,'src/faro-plan.js','src/faro-data.js','assets/loja.svg','assets/faro-planta-publica.webp']){
    assert.ok(worker.includes(path));
  }
  assert.doesNotMatch(worker,/\.xlsx/i);
});

test('Os dois desenhos partilham a grelha e mantêm a seleção e o zoom',()=>{
  const state=makeState();
  const plan={query:'silicone',zoom:0};
  selectLocation(plan,'PT','PT 41');
  assert.notEqual(PLAN_ART,PREVIOUS_ART);
  for (const art of [PLAN_ART,PREVIOUS_ART]) {
    const svg=read(art);
    assert.match(svg,/viewBox="0 0 1500 800"/);
    assert.ok(svg.includes('matrix(1 .46 -1 .46 500 90)'));
    plan.previous=art===PREVIOUS_ART;
    const page=content(state,{page:'planta',clock,plan});
    assert.ok(page.includes('src="'+art+'"'));
    assert.match(page,/class="plan-marker"[^>]*><b>PT 41<\/b>/);
    assert.match(page,/>325%<\/button>/);
    assert.match(page,/class="plan-locator"/);
  }
});

test('As placas abrem secções válidas e podem ser ocultadas sem retirar a lista',()=>{
  const state=makeState();
  const plan={query:'',zoom:0,expanded:true};
  const page=()=>content(state,{page:'planta',clock,plan});
  const labels=[...page().matchAll(/class="plan-tag"[^>]*data-value="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(labels).size,8);
  assert.ok(labels.every(planSection));
  plan.hideNames=true;
  assert.doesNotMatch(page(),/class="plan-tag"/);
  assert.equal(page().match(/class="plan-row"/g).length,30);
});

test('A vista apresenta tarefas da zona inteira sem replicar pendentes por linear',()=>{
  const state=makeState();
  const plan={query:'',zoom:0};
  const page=()=>content(state,{page:'planta',clock,plan});
  const info=()=>page().split('class="plan-info"')[1].split('class="card plan-tasks"')[0];
  assert.deepEqual(PLAN_SECTIONS.filter(s=>s.taskZone).map(s=>s.taskZone),['Corredor central','Topos']);
  selectLocation(plan,'Topo','Topo 5');
  assert.match(info(),/2 por fazer/);
  assert.match(info(),/data-value="Topos"[^>]*data-scope="pending"/);
  for (const r of state.records.filter(r=>r.zone==='Topos')) r.status=1;
  assert.match(info(),/data-value="Topos"[^>]*data-scope="all"/);
  selectLocation(plan,'PT','PT 41');
  assert.doesNotMatch(info(),/data-act="select-zone"|por fazer/);
  plan.query='"><script>alert(1)</script>';
  assert.doesNotMatch(page(),/<script>/);
  assert.match(page(),/Sem resultados/);
});
