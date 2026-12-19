import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {FARO_DEPARTMENTS,FARO_ZOOM,faroDepartment,faroTasks} from '../src/faro-map.js';
import {createState,startDay,ZONES} from '../src/model.js';
import {content} from '../src/views.js';

const clock={date:'2026-12-19',time:'09:20'};
const data=createState();
startDay(data,clock.date);
const render=(chart,extra={})=>content(data,{page:'inicio',clock,date:clock.date,chart,...extra});

test('As vistas originais continuam disponíveis e a lista não carrega imagens',()=>{
  const original=render('map');
  assert.match(original,/src="assets\/loja.svg"/);
  assert.match(original,/>Planta de Faro</);
  const list=render('zones-list').split('id="zones"')[1];
  assert.doesNotMatch(list,/src="assets\/(loja\.svg|faro-planta-publica\.webp)"/);
  assert.equal((list.match(/class="zone z\d"/g)||[]).length,ZONES.length);
});

test('A planta tem pontos únicos e acessíveis, sem zonas de tarefa inventadas',()=>{
  assert.equal(new Set(FARO_DEPARTMENTS.map(x=>x.id)).size,11);
  for (const {x,y} of FARO_DEPARTMENTS) assert.ok(x>0&&x<100&&y>0&&y<100);
  assert.deepEqual(FARO_DEPARTMENTS.map(x=>x.taskZone).filter(Boolean),['Corredor central']);
  const screen=render('faro',{faroArea:'pintura',faroZoom:2});
  assert.match(screen,/faro-planta-publica\.webp/);
  assert.equal((screen.match(/class="faro-pin"/g)||[]).length,11);
  assert.match(screen,/aria-label="4. Pintura e drogaria"/);
  assert.match(screen,/Secção de referência, sem contagem própria de tarefas/);
  assert.doesNotMatch(screen,/data-act="select-zone"/);
  assert.match(screen,new RegExp('ampliação atual '+Math.round(FARO_ZOOM[2]*100)+'%'));
  assert.doesNotMatch(FARO_DEPARTMENTS.map(x=>x.name).join(' '),/cofre|armazém|técnic|arquivo/i);
});

test('O corredor usa a zona operacional existente, sem duplicação',()=>{
  const group={zone:'Corredor central',total:3,done:1};
  assert.equal(faroTasks(faroDepartment('corredor'),[group]),group);
  assert.equal(faroTasks(faroDepartment('pintura'),[group]),undefined);
  assert.match(render('faro',{faroArea:'corredor'}),/data-act="select-zone" data-value="Corredor central"/);
  const worker=readFileSync(new URL('../sw.js',import.meta.url),'utf8');
  assert.match(worker,/assets\/faro-planta-publica\.webp/);
  assert.doesNotMatch(worker,/\.xlsx/i);
});
