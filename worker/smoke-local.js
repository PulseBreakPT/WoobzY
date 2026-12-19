import assert from 'node:assert/strict';
const origin='http://127.0.0.1:8245';
const LOCAL_TEST_PIN='7649';
const req=(path,init={})=>fetch(origin+path,{redirect:'manual',...init});
const login=pin=>req('/entrar',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:'pin='+pin});
if(process.argv[2]==='restart'){
  assert.equal((await login(LOCAL_TEST_PIN)).status,429);
  console.log('OK: limite de tentativas preservado após reiniciar o Worker.');
}else{
  assert.equal((await req('/')).headers.get('location'),'/entrar');
  for(const path of ['/src/app.js','/assets/faro.webp','/plano-privado.json','/ui.css','/sessao','/sw.js'])assert.equal((await req(path)).status,401,path);
  const approved=await login(LOCAL_TEST_PIN);
  assert.equal(approved.status,303);
  const session=approved.headers.get('set-cookie').split(';')[0];
  const headers={Cookie:session};
  const page=await req('/',{headers});
  assert.equal(page.status,200);
  assert.match(await page.text(),/name="woobzy-private"/);
  assert.equal((await req('/src/app.js',{headers})).status,200);
  assert.equal((await req('/sw.js',{headers})).status,404);
  assert.equal((await req('/worker/index.js',{headers})).status,404);
  const plan=await req('/plano-privado.json',{headers});
  assert.equal(plan.status,200);
  assert.match(plan.headers.get('cache-control'),/no-store/);
  const data=await plan.json();
  assert.equal(data.entries[0].topic,'Plano sintético privado');
  assert.notEqual(data.entries[0].id,'sintetico');
  assert.equal((await req('/sair',{method:'POST',headers:{...headers,Origin:origin}})).status,303);
  assert.equal((await req('/plano-privado.json',{headers})).status,401);
  for(let i=0;i<5;i++)assert.equal((await login('1111')).status,401);
  assert.equal((await login(LOCAL_TEST_PIN)).status,429);
  console.log('OK: autenticação, controlo de ficheiros, plano automático, saída e limite de tentativas.');
}
