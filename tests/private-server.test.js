import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createPrivateServer} from '../server/private-server.js';

const row={id:'exemplo-sintetico',category:'Departamento fictício',topic:'Plano sintético privado',orderDate:'2027-01-04',deliveryDate:'2027-01-11',documentDate:'2027-01-11',week:2,status:'planned',page:1};
const envFor=(dir)=>({WOOBZY_ORIGIN:'https://test.invalid',WOOBZY_PIN:'7649',WOOBZY_SERVER_SECRET:'secret-test-only-this-is-not-production',WOOBZY_STATE_DIR:dir,WOOBZY_PLAN_FILE:join(dir,'plan.json')});
async function withEnv(fn){
  const dir=mkdtempSync(join(tmpdir(),'woobzy-test-'));
  const env=envFor(dir);
  writeFileSync(env.WOOBZY_PLAN_FILE,JSON.stringify({version:1,year:2027,entries:[row]}));
  try{await fn(env);}finally{rmSync(dir,{recursive:true,force:true});}
}
async function run(env,clock,work){
  const server=createPrivateServer(env,clock);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const get=(path,init={})=>fetch('http://127.0.0.1:'+server.address().port+path,{redirect:'manual',...init});
  const login=(pin,origin=env.WOOBZY_ORIGIN)=>get('/entrar',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:'pin='+pin});
  try{await work(get,login);}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
test('Bloqueia o painel e todos os ficheiros sem sessão; PIN abre o plano e a saída revoga o acesso',async()=>withEnv(async env=>{
  await run(env,()=>1000,async(get,login)=>{
    assert.equal((await get('/')).headers.get('location'),'/entrar');
    for(const url of ['/src/app.js','/assets/faro.webp','/plano-privado.json','/ui.css','/sessao','/sw.js']){
      assert.equal((await get(url)).status,401);
    }
    assert.equal((await login('7649','https://outra.invalid')).status,403);
    const ok=await login('7649');
    assert.equal(ok.status,303);
    const set=ok.headers.get('set-cookie');
    assert.match(set,/__Host-woobzy-session=[a-f0-9]{64}; Path=\/; Max-Age=28800; HttpOnly; SameSite=Strict; Secure/);
    const session=set.split(';')[0],auth={Cookie:session};
    const page=await get('/',{headers:auth});
    assert.equal(page.status,200);
    assert.match(await page.text(),/name="woobzy-private"/);
    const plan=await get('/plano-privado.json',{headers:auth});
    assert.equal(plan.status,200);
    assert.match(plan.headers.get('cache-control'),/no-store/);
    const data=await plan.json();
    assert.equal(data.entries[0].topic,row.topic);
    assert.notEqual(data.entries[0].id,row.id);
    assert.equal((await get('/src/app.js',{headers:auth})).status,200);
    assert.equal((await get('/server/private-server.js',{headers:auth})).status,404);
    assert.equal((await get('/sw.js',{headers:auth})).status,404);
    assert.equal((await get('/sair',{method:'POST',headers:{...auth,Origin:env.WOOBZY_ORIGIN}})).status,303);
    assert.equal((await get('/plano-privado.json',{headers:auth})).status,401);
  });
}));
test('O limite global de tentativas sobrevive a um reinício e volta a abrir no prazo definido',async()=>withEnv(async env=>{
  let time=50_000;
  await run(env,()=>time,async(_get,login)=>{
    for(let i=0;i<5;i++)assert.equal((await login('1111')).status,401);
    assert.equal((await login('7649')).status,429);
  });
  await run(env,()=>time,async(_get,login)=>{
    assert.equal((await login('7649')).status,429);
    time+=30*60_000+1;
    assert.equal((await login('7649')).status,303);
  });
}));
test('O servidor não abre em produção com PIN ou carregamento por configurar',()=>{
  assert.throws(()=>createPrivateServer({WOOBZY_ORIGIN:'https://test.invalid'}),/Falta configurar/);
});
