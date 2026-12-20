import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createState, startDay, setStatus, parseBackup, tasksFor} from '../src/model.js';
import {
  barKey, barOptions, content, mobile, results, shell, zoneSheet, roundBookmark,
  matchingTasks, filterLabel, filterForm
} from '../src/views.js';
import {loginPage} from '../server/login-page.js';

const clock={date:'2026-12-20',time:'09:10'};
const ui={clock,page:'inicio',date:clock.date,tab:'pending',sort:'priority',zone:'',priority:'',chart:'ring'};
function day(){
  const state=createState();
  startDay(state,clock.date);
  return state;
}
const focus=output=>output.split('aria-label="Destaque da ronda">')[1].split('</section>')[0];

test('Destaca o atraso de maior prioridade e mantém a próxima hora acessível',()=>{
  const state=day();
  state.records[0].priority=2;
  const before=structuredClone(state);
  const output=content(state,ui);
  const top=focus(output);
  assert.match(top,/Em atraso<time>08:45/);
  assert.match(top,/Há 25 min/);
  assert.match(top,/A seguir<time>09:15/);
  assert.equal(top.match(/finish-next"[^>]*data-id="([^"]+)"/)[1],state.records[1].id);
  assert.ok(!output.split('class="card task-panel"')[1].includes(state.records[1].id));
  assert.ok(content(state,{...ui,page:'tarefas'}).includes(state.records[1].id));
  assert.deepEqual(state,before);
  assert.deepEqual(parseBackup(JSON.stringify(state)),before);
});

test('Concluir avança o destaque, incluindo no minuto exato e em dias diferentes',()=>{
  const state=day();
  const previous={...state.records[0],routine:'',date:'2026-12-19',time:'',id:'anterior',title:'Pendente de ontem'};
  state.records.push(previous);
  const first=focus(content(state,ui));
  assert.match(first,/Pendente de ontem/);
  assert.doesNotMatch(first,/Há /);
  setStatus(previous,1,clock.date);
  assert.match(focus(content(state,{...ui,clock:{...clock,time:'08:30'}})),/A seguir<time>08:30<\/time><small>Agora/);
});

test('A ocorrência abre os alertas e desaparece do painel quando resolvida',()=>{
  const state=day();
  const issue={...state.records[0],kind:'issue',routine:'',id:'falha',title:'Teste <sinalização>'};
  state.records.push(issue);
  const output=content(state,ui);
  assert.match(output,/class="issue-link" data-act="alert"/);
  assert.match(output,/1 ocorrência aberta/);
  assert.match(output,/Teste &lt;sinalização&gt;/);
  setStatus(issue,2,clock.date);
  assert.doesNotMatch(content(state,ui),/class="issue-link"/);
});

test('A pesquisa global liga códigos, artigos e a página de contactos sem ler o cofre',()=>{
  const state=day();
  const exact=results(state,'pt41',clock);
  assert.match(exact,/data-act="find-location" data-value="PT" data-code="PT 41"/);
  assert.doesNotMatch(exact,/PT 42/);
  assert.match(results(state,'silicone',clock),/PT 41/);
  assert.match(results(state,'pintura',clock),/data-act="find-all"/);
  assert.match(results(state,'contactos',clock),/data-act="go" data-value="pedidos"/);
  assert.doesNotMatch(results(state,'PT 999999',clock),/find-location/);
});

test('Há acesso progressivo ao histórico sem perder nem repetir resultados',()=>{
  const state=day();
  state.records=Array.from({length:61},(_,i)=>({...state.records[0],title:'Pesquisa '+i,id:'item'+i,routine:''}));
  const first=results(state,'pesquisa',clock);
  assert.equal(first.match(/data-act="open"/g).length,30);
  assert.match(first,/data-act="more-results"/);
  const all=results(state,'pesquisa',clock,null,90);
  assert.equal(new Set([...all.matchAll(/data-id="(item\d+)"/g)].map(m=>m[1])).size,61);
  assert.doesNotMatch(all,/more-results/);
});

test('O ecrã de PIN é autónomo e preserva o contrato do formulário privado',()=>{
  const page=loginPage('<aviso>');
  assert.match(page,/action="\/entrar" method="post"/);
  assert.match(page,/type="password" inputmode="numeric" pattern="\[0-9\]\{4\}" maxlength="4" required/);
  assert.match(page,/role="alert" id="error">&lt;aviso&gt;/);
  assert.doesNotMatch(page,/<script|<link|<img|<aviso>|url\(/);
  assert.doesNotMatch(loginPage(),/aria-invalid|role="alert"/);
});

test('As combinações editoriais mantêm contraste de texto normal nos dois temas',()=>{
  const css=readFileSync(new URL('../styles.css', import.meta.url),'utf8');
  function tokens(block){
    return Object.fromEntries([...block.matchAll(/--([\w-]+):#([0-9a-f]{3,6});/g)].map(([,name,color])=>[name,color]));
  }
  function luminance(hex){
    const rgb=hex.length===3?hex.replace(/./g,'$&$&'):hex;
    const [r,g,b]=rgb.match(/../g).map(pair=>parseInt(pair,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    return .2126*r+.7152*g+.0722*b;
  }
  const light=tokens(css.split(':root {')[1].split('}')[0]);
  const dark=tokens(css.split(':root[data-theme=dark] {')[1].split('}')[0]);
  for(const colors of [light,{...light,...dark}]){
    const pairs=[['ink','paper'],['muted','stripe'],['muted','wash'],['red-ink','warm'],['red-ink','paper'],
      ['yellow','carbon'],['white','red'],['success','positive-bg'],['warning','warning-bg']];
    for(const [text,background] of pairs){
      const a=luminance(text==='white'?'ffffff':colors[text]),b=luminance(colors[background]);
      assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,text+' / '+background);
    }
  }
});

test('A barra mantém cinco ações e rejeita opções inválidas do dispositivo',()=>{
  const state=day();
  const original=structuredClone(state);
  for(const key of [null,'','__proto__','constructor','<img>','privado']) {
    assert.equal(barKey(key),'agenda');
    assert.equal(mobile({...ui,shortcut:key}),mobile(ui));
  }
  for(const key of ['agenda','planta','ronda','pedidos','notas','relatorios','search','alert']){
    const current={...ui,shortcut:key,page:key==='search'||key==='alert'?'inicio':key};
    const output=mobile(current);
    assert.equal(output.match(/<button /g).length,5);
    assert.equal(output.match(/aria-current="page"/g).length,1);
    const action=['search','alert'].includes(key)?key:'go';
    assert.ok(output.includes('data-act="'+action+'" data-value="'+key+'"'));
    const picker=barOptions(current);
    assert.equal(picker.match(/aria-pressed="true"/g).length,1);
    assert.match(picker,new RegExp('data-value="'+key+'"[^>]*aria-pressed="true"'));
    const menu=shell(state,current,'',true);
    assert.match(menu,/href="#agenda"/);
    assert.match(menu,/data-act="bar-options"/);
    assert.doesNotMatch(menu,/private-logout/);
    assert.match(shell(state,{...current,privateHost:true},'',true),/private-logout/);
  }
  assert.deepEqual(state,original);
});

test('Iniciar e continuar a ronda apontam à tarefa em destaque, mesmo fora da ordem da lista',()=>{
  const state=day();
  const [first,second,third]=state.records;
  first.time='23:00';
  for (const task of [second,third]){
    const page=content(state,ui);
    assert.ok(page.includes('data-act="start-round" data-value="ronda" data-id="'+task.id+'"'));
    assert.ok(focus(page).includes('data-id="'+task.id+'"'));
    setStatus(task,1,clock.date);
  }
  assert.match(content(state,ui),/aria-label="Concluídas, 2 de 14, 14%"/);
  for (const task of state.records) setStatus(task,1,clock.date);
  assert.doesNotMatch(content(state,ui),/data-act="start-round"/);
  assert.match(content(state,ui),/100%/);
  state.records=[];
  assert.doesNotMatch(content(state,ui),/start-round|NaN|Infinity/);
});

test('Na ronda guiada a ocorrência usa a tarefa visível e o progresso respeita a zona',()=>{
  const state=day();
  const group=state.records.filter(r=>r.zone==='Caixas');
  setStatus(group[0],1,clock.date);
  const output=content(state,{...ui,page:'ronda',roundMode:'focus',roundZone:'Caixas',roundIndex:0});
  assert.match(output,/data-act="choose-zone"/);
  assert.match(output,/aria-label="Progresso da zona" max="3" value="1"/);
  assert.ok(output.includes('data-act="new" data-value="issue" data-id="'+group[1].id+'"'));
  assert.ok(output.includes('class="step-next" data-act="open" data-id="'+group[2].id+'"'));
  assert.equal((output.match(/data-act="toggle"/g)||[]).length,1);
});

test('A pesquisa separa os registos dos locais e ilustra apenas uma referência inequívoca',()=>{
  const state=day();
  state.records[0].title='Teste PT 41';
  const map=q=>results(state,q,clock,null,undefined,'map');
  const records=results(state,'pt 41',clock,null,undefined,'records');
  assert.match(records,/Teste PT 41/);
  assert.doesNotMatch(records,/find-location|location-preview|page-result/);
  assert.doesNotMatch(map('pt 41'),/Teste PT 41|result-list|page-result/);
  assert.match(map('pt 41'),/location-preview/);
  assert.match(map('pt 41'),/Abrir na planta/);
  assert.match(map('pintura'),/data-act="find-all"/);
  for(const term of ['','topos','pintura','PT 999999']) assert.doesNotMatch(map(term),/location-preview/);
  assert.doesNotMatch(map('PT 999999'),/find-location/);
  assert.ok((map('').match(/data-act="find-location"/g)||[]).length<=30);
});

test('A agenda e as vistas por zona e hora têm grupos independentes sem duplicar controlos',()=>{
  const state=day();
  for(const screen of [{page:'agenda'},{page:'tarefas',sort:'zone'},{page:'tarefas',sort:'time'}]){
    const output=content(state,{...ui,...screen});
    const keys=[...output.matchAll(/<details class="period" data-group="([^"]+)" open>/g)].map(m=>m[1]);
    assert.ok(keys.length>1);
    assert.equal(new Set(keys).size,keys.length);
    assert.equal(output.match(/data-act="toggle"/g).length,state.records.length);
    assert.equal((output.match(/id="now-line"/g)||[]).length,screen.sort==='zone'?0:1);
  }
});

test('Zonas abre as pendentes e só permite iniciar rondas com trabalho por fazer',()=>{
  const tasks=tasksFor(day(),clock.date);
  const boxes=tasks.filter(r=>r.zone==='Caixas');
  const first=zoneSheet(tasks,clock);
  assert.equal((first.match(/data-act="guide-zone"/g)||[]).length,5);
  assert.match(first,/data-value="Caixas" data-scope="pending"/);
  assert.match(first,/1 em atraso/);
  for (const task of boxes) setStatus(task,1,clock.date);
  const next=zoneSheet(tasks,clock);
  assert.match(next,/data-value="Caixas" data-scope="all"/);
  assert.doesNotMatch(next,/data-act="guide-zone" data-value="Caixas"/);
  assert.match(next,/aria-label="Caixas" max="3" value="3"/);
  const empty=zoneSheet([],clock);
  assert.equal((empty.match(/Sem tarefas/g)||[]).length,5);
  assert.doesNotMatch(empty,/guide-zone|Infinity|NaN/);
});

test('O filtro antecipa a lista do separador atual sem alterar os dados',()=>{
  const state=day();
  const tasks=tasksFor(state,clock.date);
  setStatus(tasks[0],1,clock.date);
  const initial=structuredClone(state);
  for (const [tab,count] of [['pending',13],['done',1],['high',2],['late',2],['all',14]]) {
    const current={...ui,tab,page:'tarefas'};
    assert.equal(matchingTasks(tasks,current).subset.length,count);
    assert.equal(filterLabel(tasks,current),count===1?'Ver 1 tarefa':`Ver ${count} tarefas`);
    assert.equal((content(state,current).match(/class="row-label"/g)||[]).length,count);
  }
  assert.deepEqual(state,initial);
});

test('As opções do painel de filtros correspondem à seleção, incluindo prioridade zero',()=>{
  const tasks=tasksFor(day(),clock.date);
  const current={...ui,zone:'Caixas',priority:'0',sort:'time'};
  const form=filterForm(current,tasks);
  assert.match(form,/name="zone" value="Caixas" checked/);
  assert.match(form,/name="priority" value="0" checked/);
  assert.match(form,/name="sort" value="time" checked/);
  assert.equal((form.match(/ checked/g)||[]).length,3);
  assert.match(form,/aria-live="polite">Aplicar · 1 tarefa/);
  assert.equal(filterLabel(tasks,{...current,tab:'done'}),'Aplicar · 0 tarefas');
});

test('A retoma usa o identificador, respeita a zona e expira ao mudar de dia',()=>{
  const tasks=tasksFor(day(),clock.date);
  const task=tasks.find(r=>r.zone==='Topos');
  const paused={date:clock.date,zone:task.zone,id:task.id};
  assert.equal(roundBookmark([...tasks].reverse(),{...ui,paused}),task);
  for(const key of [{date:'2026-12-19'},{zone:'Caixas'},{id:'removida'}]){
    assert.equal(roundBookmark(tasks,{...ui,paused:{...paused,...key}}),undefined);
  }
  assert.equal(roundBookmark(tasks,{...ui,paused:{...paused,zone:''}}),task);
  setStatus(task,1,clock.date);
  assert.equal(roundBookmark(tasks,{...ui,paused}),undefined);
});

test('Só existe uma ação de retoma e a planta fica acessível durante a ronda',()=>{
  const state=day();
  const {id,zone}=state.records[0];
  const paused={id,zone,date:clock.date};
  for (const page of ['inicio','planta','agenda']) {
    const current={...ui,paused,page};
    const screen=shell(state,current,content(state,current));
    assert.equal((screen.match(/data-act="resume"/g)||[]).length,1);
    assert.doesNotMatch(screen,/data-act="start-round"/);
  }
  const guided={...ui,paused,page:'ronda',roundMode:'focus',roundZone:zone,roundIndex:0};
  const screen=shell(state,guided,content(state,guided));
  assert.doesNotMatch(screen,/data-act="resume"/);
  assert.match(screen,/class="step-tools">[^]*?data-act="go" data-value="planta"/);
  assert.match(screen,/Em atraso · 40 min/);
});
