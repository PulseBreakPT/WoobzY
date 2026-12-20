import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createState,startDay,setStatus,dayReport,tasksFor} from '../src/model.js';
import {alertPanel,content,shell,nav,types,detail,recordForm,results,dialog} from '../src/views.js';
import sprite from '../src/icons.js';

const clock={date:'2026-12-19',time:'09:20'};
const state=createState();
startDay(state,clock.date);
const root='https://pulsebreakpt.github.io/WoobzY/';
const file=path=>new URL('../'+path,import.meta.url);

test('As onze páginas produzem conteúdo com ícones locais nos dois temas',()=>{
  assert.equal(Object.keys(nav).length,11);
  for(const theme of ['dark','light']) for(const page of Object.keys(nav)) {
    const ui={clock,page,date:clock.date,zone:'',priority:'',sort:'priority',tab:'pending',list:'open',chart:'ring'};
    const data={...state,theme};
    const output=shell(data,ui,content(data,ui));
    assert.equal((output.match(/<h1>/g)||[]).length,1);
    assert.doesNotMatch(output,/undefined|\bNaN\b/);
    for(const [,name] of output.matchAll(/href="#i-(\w+)"/g)) {
      assert.ok(sprite.includes('id="i-'+name+'"'),name);
    }
  }
});

test('O texto do utilizador é apresentado como texto em listas, pesquisa e edição',()=>{
  const item={...state.records[0],title:'<b>material</b>',body:'" & <u>texto</u>'};
  for(const view of [detail(item,clock),results(state,'',clock,[item]),
    recordForm({item,kind:'task',today:clock.date})]){
    assert.ok(view.includes('&lt;b&gt;material&lt;/b&gt;'));
    assert.doesNotMatch(view,/<b>material|<u>texto/);
  }
});

test('O README aponta para o site, a agenda e a ronda',()=>{
  const readme=readFileSync(file('README.md'),'utf8');
  for(const key of ['','#agenda','#ronda','#relatorios']) assert.ok(readme.includes('('+root+key+')'));
});

test('O modo offline só guarda recursos públicos do WoobzY e ignora pedidos externos',async()=>{
  const callbacks={}, cached=[];
  const caches={open:async()=>({addAll:async list=>cached.push(...list),match:async req=>req.url})};
  let ready=false;
  const self={registration:{scope:root},skipWaiting:()=>{ready=true;},addEventListener:(name,fn)=>{callbacks[name]=fn;}};
  runInNewContext(readFileSync(file('sw.js'),'utf8'),{Request,URL,caches,self});
  let pending;
  callbacks.install({waitUntil:p=>{pending=p;}});
  await pending;
  assert.equal(ready,true);
  assert.ok(cached.length>10);
  for(const {url} of cached) {
    assert.ok(url.startsWith(root));
    assert.ok(existsSync(file(url.slice(root.length)||'index.html')),url);
  }
  let response;
  const dispatch=request=>callbacks.fetch({request,respondWith:p=>{response=p;}});
  dispatch(new Request('https://example.com/'));
  dispatch(new Request(root+'src/app.js',{method:'POST'}));
  dispatch(new Request(root+'dados-privados.json'));
  dispatch(new Request(root+'dados-privados.json#inicio'));
  dispatch(new Request(root+'?private=1#ronda'));
  assert.equal(response,undefined);
  for (const path of ['src/app.js','#inicio','#ronda','index.html#agenda']) {
    response=undefined;
    const request=new Request(root+path);
    dispatch(request);
    assert.equal(await response,request.url);
  }
});

test('A antiga página, atalhos e registos não surgem no painel nem na agenda',()=>{
  const ui={clock,page:'inicio',date:clock.date,zone:'',priority:'',sort:'priority',tab:'all',list:'all',chart:'ring'};
  const old={...state.records[0],id:'legacy',kind:'order',title:'Referência antiga',routine:'',status:1};
  const data={...state,records:[...state.records,old]};
  assert.ok(!Object.hasOwn(nav,'encomendas'));
  assert.deepEqual(Object.keys(types).sort(),['issue','note','task']);
  for (const page of [...Object.keys(nav),'encomendas']) {
    const current={...ui,page};
    const screen=shell(data,current,content(data,current));
    assert.doesNotMatch(screen,page==='oportunidades'?/Referência antiga|data-value="order"/i:/encomenda|Referência antiga|data-value="order"/i);
  }
  assert.doesNotMatch(results(data,'',clock),/Referência antiga/i);
  assert.match(content(data,ui),/data-value="relatorios" aria-label="Ver resumo"[^>]*>.*Resumo<\/button>/);
  assert.doesNotMatch(shell(data,ui,'',true),/encomenda/i);
  assert.ok(data.records.includes(old));
});

test('Os diálogos têm ícones visíveis e um botão de fechar',()=>{
  const popup=dialog('Criar registo','');
  assert.match(popup,/aria-label="Fechar"/);
  assert.match(sprite,/id="i-X"/);
});

const homeUI={
  page:'inicio',clock:{...clock,time:'08:15'},date:clock.date,
  tab:'pending',priority:'',sort:'priority',zone:'',chart:'ring'
};
const overview=data=>content(data,homeUI).split('<section class="card task-panel">')[0];

test('O destaque abre a próxima tarefa e acompanha o progresso da ronda',()=>{
  const data=structuredClone(state);
  const first=overview(data);
  assert.match(first,/A seguir<time>08:30/);
  assert.match(first,/Verificar saídas de emergência e extintores/);
  assert.match(first,/Iniciar ronda/);
  setStatus(data.records[0],1,clock.date);
  const second=overview(data);
  assert.match(second,/Continuar ronda/);
  assert.match(second,/A seguir<time>08:45/);
  assert.match(second,/7%/);
  assert.ok(second.includes('data-id="'+data.records[1].id+'"'));
  assert.doesNotMatch(second,/extintores/);
});

test('Sem uma hora futura, o destaque distingue pendentes, ronda terminada e dia vazio',()=>{
  const data=structuredClone(state);
  data.records.forEach(r=>{r.time='';});
  assert.match(overview(data),/Por concluir/);
  data.records.forEach(r=>setStatus(r,1,clock.date));
  assert.match(overview(data),/Ronda concluída/);
  assert.match(overview(data),/100%/);
  assert.match(overview(data),/data-value="relatorios"/);
  data.records=[];
  assert.match(overview(data),/Sem tarefas/);
  assert.doesNotMatch(overview(data),/NaN|undefined|Ronda concluída/);
});

test('A lista completa mantém a seleção e o gráfico dá acesso às mesmas cinco zonas nas duas vistas',()=>{
  const filtered=content(state,{...homeUI,priority:'1',sort:'time'});
  assert.match(filtered,/data-act="full-list"/);
  assert.match(filtered,/Ver lista completa \(6\)/);
  assert.match(filtered,/Média · Por hora/);
  for (const chart of ['ring','bars']) {
    const screen=content(state,{...homeUI,chart});
    assert.ok(screen.includes('data-value="'+chart+'" data-id="" aria-pressed="true"'));
    assert.equal((screen.match(/<button class="zone /g)||[]).length,5);
    assert.equal((screen.match(chart==='ring'?/<circle class="sector /g:/<progress /g)||[]).length,5);
  }
});

test('A agenda assinala dias com registos sem materializar a rotina da semana seguinte',()=>{
  const data=structuredClone(state);
  const screen=content(data,{...homeUI,page:'agenda',date:'2026-12-26'});
  assert.equal((screen.match(/day-mark filled/g)||[]).length,7);
  assert.doesNotMatch(screen,/data-act="toggle"/);
  assert.deepEqual(data,state);
});

test('O relatório e a cópia mostram os mesmos pendentes e ocorrências em aberto',()=>{
  const data=structuredClone(state);
  const item={...data.records[0],kind:'issue',routine:'',id:'aberta',title:'Limpar a entrada'};
  data.records.push(item,{...item,id:'outra',title:'Nota futura',date:'2026-12-20'});
  setStatus(data.records[0],1,clock.date);
  for (const output of [content(data,{...homeUI,page:'relatorios'}),dayReport(data,clock.date,tasksFor(data,clock.date))]) {
    assert.match(output,/Ocorrências em aberto/);
    assert.match(output,/Limpar a entrada/);
    assert.match(output,/Confirmar a abertura das caixas/);
    assert.doesNotMatch(output,/Nota futura|extintores/);
  }
});

test('O filtro de atrasos respeita a hora, a zona, a prioridade e o fecho da tarefa',()=>{
  const data=structuredClone(state);
  const ui={...homeUI,page:'tarefas',clock:{...clock,time:'09:30'},tab:'late'};
  const overdue=options=>content(data,{...ui,...options});
  assert.match(overdue(),/4 em atraso/);
  assert.doesNotMatch(overdue(),/Recolher carrinhos e cestos/);
  assert.match(overdue({zone:'Exterior'}),/1 em atraso/);
  assert.match(overdue({zone:'Exterior',priority:'0'}),/Sem resultados/);
  setStatus(data.records[3],1,clock.date);
  assert.match(overdue({zone:'Exterior'}),/0 em atraso/);
  const carried={...data.records[0],id:'anterior',routine:'',date:'2026-12-18',time:'',title:'Pendente de ontem'};
  data.records.push(carried);
  assert.match(overdue(),/Pendente de ontem/);
  const early=content(state,{...homeUI,clock:{...clock,time:'08:30'}});
  assert.doesNotMatch(early,/data-act="overdue"/);
});

test('As ações rápidas levam ao cofre e o progresso da ronda reflete cada zona',()=>{
  const data=structuredClone(state);
  setStatus(data.records[1],1,clock.date);
  const home=content(data,homeUI);
  assert.match(home,/class="shortcut [^"]+" data-act="go" data-value="pedidos"/);
  const round=content(data,{...homeUI,page:'ronda',roundZone:'Caixas'});
  assert.match(round,/progress aria-label="Caixas" max="3" value="1"/);
  assert.match(round,/progress aria-label="Exterior" max="3" value="0"/);
  assert.match(round,/progress aria-label="Progresso da ronda" max="14" value="1"/);
});

test('O visto do destaque conclui apenas a próxima tarefa e desaparece no fim',()=>{
  const data=structuredClone(state);
  const id=data.records[0].id;
  assert.ok(overview(data).includes('finish-next" data-act="toggle" data-value="" data-id="'+id+'"'));
  data.records.forEach(r=>setStatus(r,1,clock.date));
  assert.doesNotMatch(overview(data),/finish-next/);
});

test('O mês distingue registos e previsões sem criar dias, mesmo na viragem de ano',()=>{
  const data=structuredClone(state);
  const screen=content(data,{...homeUI,page:'agenda',calendar:'month'});
  assert.equal((screen.match(/data-act="day"/g)||[]).length,35);
  assert.match(screen,/day-mark filled forecast/);
  assert.equal((screen.match(/aria-current="date"/g)||[]).length,1);
  assert.match(screen,/data-value="2027-01-03"/);
  assert.deepEqual(data,state);
});

test('O marcador de agora fica entre as horas do dia e não surge nas previsões',()=>{
  const ui={...homeUI,clock,page:'agenda'};
  const screen=content(state,ui);
  assert.equal((screen.match(/id="now-line"/g)||[]).length,1);
  assert.ok(screen.indexOf('>09:15<')<screen.indexOf('id="now-line"'));
  assert.ok(screen.indexOf('id="now-line"')<screen.indexOf('>09:30<'));
  const tomorrow=content(state,{...ui,date:'2026-12-20'});
  assert.doesNotMatch(tomorrow,/id="now-line"|data-act="toggle"/);
  assert.match(tomorrow,/Manhã/);
  assert.match(tomorrow,/Tarde/);
});

test('As vistas por hora e zona conservam o filtro e incluem tarefas sem hora',()=>{
  const data=structuredClone(state);
  data.records[1].time='';
  const screen=sort=>content(data,{...homeUI,page:'tarefas',zone:'Caixas',sort});
  assert.match(screen('time'),/Sem hora/);
  for (const sort of ['time','zone','priority']) {
    assert.equal((screen(sort).match(/data-act="toggle"/g)||[]).length,3);
    assert.doesNotMatch(screen(sort),/extintores/);
    assert.match(screen(sort),/abertura das caixas/);
  }
});

test('Na ronda individual saltar não conclui nem altera os registos',()=>{
  const data=structuredClone(state);
  const ui={...homeUI,page:'ronda',roundMode:'focus',roundZone:'Caixas'};
  const task=index=>content(data,{...ui,roundIndex:index});
  assert.match(task(0),/abertura das caixas/);
  assert.doesNotMatch(task(1),/abertura das caixas/);
  assert.match(task(1),/reforçar as caixas/);
  assert.deepEqual(data,state);
  data.records.filter(r=>r.zone==='Caixas').forEach(r=>setStatus(r,1,clock.date));
  assert.match(task(1),/Zona concluída/);
  assert.match(task(1),/data-act="next-zone"/);
  data.records.forEach(r=>setStatus(r,1,clock.date));
  assert.match(task(0),/Ronda concluída/);
  assert.doesNotMatch(task(0),/data-act="toggle"|data-act="skip-step"/);
});

test('A pesquisa permite navegar sem acentos e os alertas só incluem registos',()=>{
  assert.match(results(state,'relatorios',clock),/data-value="relatorios"/);
  assert.match(results(state,'pedidos',clock),/data-value="pedidos"/);
  assert.doesNotMatch(results(state,'',clock,state.records),/page-result/);
});

test('Os marcadores abrem os pendentes ou a zona completa quando tudo está feito',()=>{
  const data=createState();
  startDay(data,clock.date);
  const map=()=>content(data,{...homeUI,chart:'map'});
  assert.equal(map().match(/class="location-pin /g).length,5);
  assert.match(map(),/location-pin [^>]+data-value="Caixas" data-scope="pending"/);
  for(const item of data.records.filter(r=>r.zone==='Caixas'))item.status=1;
  assert.match(map(),/location-pin [^>]+data-value="Caixas" data-scope="all"/);
});

test('O sino mostra uma prioridade em atraso uma vez e ignora rotinas antigas',()=>{
  const task={...state.records[0],time:'08:05',priority:0,title:'Ver <preço>'};
  const panel=alertPanel({records:[task,{...task,date:'2026-12-18'}]},clock);
  assert.equal(panel.match(/class="alert-item"/g).length,1);
  assert.match(panel,/Ver &lt;preço&gt;/);
  assert.match(panel,/Há 1 h 15 min/);
  assert.match(panel,/Alta/);
});

test('Os modelos preenchem o título e o texto sem modificar a criação livre',()=>{
  for(const [kind,title,field] of [['note','Passagem de turno','Por concluir'],['issue','Preço em falta','Artigo e referência']]){
    const params={kind,date:clock.date,today:clock.date};
    const form=recordForm({...params,preset:0});
    assert.ok(form.includes('value="'+title+'"'));
    assert.ok(form.includes('autofocus>• '+field));
    assert.match(recordForm(params),/<textarea[^>]*><\/textarea>/);
  }
});
