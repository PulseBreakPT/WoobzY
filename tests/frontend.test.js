import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createState, startDay, setStatus, parseBackup} from '../src/model.js';
import {content, results} from '../src/views.js';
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
