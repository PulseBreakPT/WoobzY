import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createState,startDay} from '../src/model.js';
import {content,shell,nav,types,detail,recordForm,results,dialog} from '../src/views.js';
import sprite from '../src/icons.js';

const clock={date:'2026-12-19',time:'09:20'};
const state=createState();
startDay(state,clock.date);
const root='https://pulsebreakpt.github.io/WoobzY/';
const file=path=>new URL('../'+path,import.meta.url);

test('As oito páginas produzem conteúdo com ícones locais nos dois temas',()=>{
  assert.equal(Object.keys(nav).length,8);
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
  assert.equal(response,undefined);
  dispatch(new Request(root+'src/app.js'));
  assert.equal(await response,root+'src/app.js');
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
    assert.doesNotMatch(screen,/encomenda|Referência antiga|data-value="order"/i);
  }
  assert.doesNotMatch(results(data,'',clock),/Referência antiga/i);
  assert.match(content(data,ui),/data-value="relatorios"[^>]*>.*Ver resumo/);
  assert.doesNotMatch(shell(data,ui,'',true),/encomenda/i);
  assert.ok(data.records.includes(old));
});

test('Os diálogos têm ícones visíveis e um botão de fechar',()=>{
  const popup=dialog('Criar registo','');
  assert.match(popup,/aria-label="Fechar"/);
  assert.match(sprite,/id="i-X"/);
});
