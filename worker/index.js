import {DurableObject} from 'cloudflare:workers';
import {parseOpportunityPlan} from '../src/opportunities.js';

const HOUR=3_600_000, AGE=8*HOUR, SHORT=30*60_000, DAY=24*HOUR;
const encoder=new TextEncoder();
const prefix='__Host-woobzy-session', devPrefix='woobzy-local-test';
const html='text/html; charset=utf-8';
const sec={
  'Cache-Control':'private, no-store, max-age=0',
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'Referrer-Policy':'same-origin',
  'X-Robots-Tag':'noindex, nofollow, noarchive',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; worker-src 'none'"
};
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const hash=async token=>hex(await crypto.subtle.digest('SHA-256',encoder.encode(token)));
const key=secret=>crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
const sign=(k,value)=>crypto.subtle.sign('HMAC',k,encoder.encode(value));
const configured=env=>/^\d{4}$/.test(env.WOOBZY_PIN||'')&&(env.WOOBZY_SERVER_SECRET||'').length>=32;
const json=value=>Response.json(value);
function reply(status,body=null,headers={}){
  return new Response(body,{status,headers:{...sec,...headers}});
}
const loginPage=(message='')=>`<!doctype html><html lang="pt-PT"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Entrar · WoobzY Faro</title><style>
:root{color-scheme:light dark;font:16px system-ui;--paper:#fff;--ink:#17202a;--bg:#f4f6f8;--edge:#dadee5}
@media(prefers-color-scheme:dark){:root{--paper:#19222e;--ink:#f7f8fb;--bg:#0e151f;--edge:#384654}}
*{box-sizing:border-box}body{display:grid;margin:0;padding:24px;min-height:100dvh;place-items:center;background:var(--bg);color:var(--ink)}main{width:min(100%,390px);padding:26px;background:var(--paper);border:1px solid var(--edge);border-radius:18px}h1{margin:0 0 6px}label,input,button{display:block;width:100%}input,button{min-height:52px;font:inherit;border-radius:10px;padding:8px 12px}input{margin-top:5px;border:1px solid var(--edge)}button{margin-top:14px;border:0;background:#c01826;color:#fff;font-weight:700;cursor:pointer}small{display:block;margin-top:12px}input:focus-visible,button:focus-visible{outline:2px solid #3476cf;outline-offset:3px}
</style></head><body><main><h1>WoobzY Faro</h1><p>Painel privado da loja.</p>
<form action="/entrar" method="post"><label for="pin">PIN de 4 dígitos</label><input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required autocomplete="off"><button type="submit">Entrar</button></form>
${message?'<p role="alert">'+message+'</p>':''}<small>O PIN é verificado no servidor. As tentativas são limitadas.</small></main></body></html>`;
function loginResponse(status,message='',extra={},method='GET'){
  return reply(status,method==='HEAD'?null:loginPage(message),{'Content-Type':html,...extra});
}
const cookie=(name,token,seconds,local)=>name+'='+token+'; Path=/; Max-Age='+seconds+'; HttpOnly; SameSite=Strict'+(local?'':'; Secure');
function sessionToken(request,name){
  const pieces=(request.headers.get('Cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));
  if(pieces.length!==1)return null;
  const token=pieces[0].slice(name.length+1);
  return /^[a-f0-9]{64}$/.test(token)?token:null;
}
async function readBounded(stream,limit){
  if(!stream)return '';
  const reader=stream.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let total=0,text='';
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>limit){await reader.cancel();return null;}
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
    return text;
  }finally{reader.releaseLock();}
}
async function planData(env){
  const raw=env.WOOBZY_PLAN_GZIP_B64;
  if(!raw||raw.length>5000||!/^[A-Za-z0-9+/]+={0,2}$/.test(raw))throw Error('Missing plan');
  const bytes=Uint8Array.from(atob(raw),c=>c.charCodeAt(0));
  const text=await readBounded(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),512_000);
  const plan=parseOpportunityPlan(text);
  const k=await key(env.WOOBZY_SERVER_SECRET);
  return {...plan,entries:await Promise.all(plan.entries.map(async row=>({...row,id:hex(await sign(k,'opportunity:'+row.id)).slice(0,32)})))};
}

export class AccessControl extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    this.ctx=ctx;
    this.env=env;
    this.sql=ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS attempts (at INTEGER NOT NULL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS attempt_time ON attempts(at)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, version TEXT NOT NULL)');
    this.setup=configured(env)?key(env.WOOBZY_SERVER_SECRET).then(async k=>({
      k,signature:await sign(k,'pin:'+env.WOOBZY_PIN),version:hex(await sign(k,'session-version:'+env.WOOBZY_PIN))
    })):null;
  }
  async fetch(request){
    if(!this.setup||request.method!=='POST')return new Response(null,{status:503});
    const {k,signature,version}=await this.setup;
    const {token,pin}=await request.json();
    const id=typeof token==='string'&&/^[a-f0-9]{64}$/.test(token)?await hash(token):null;
    const t=Date.now(), path=new URL(request.url).pathname;
    if(path==='/sessao'){
      return json({valid:Boolean(id&&this.sql.exec('SELECT 1 FROM sessions WHERE id=? AND expires>? AND version=?',id,t,version).toArray().length)});
    }
    if(path==='/sair'){
      if(id)this.sql.exec('DELETE FROM sessions WHERE id=?',id);
      return json({ok:true});
    }
    if(path!=='/entrar')return new Response(null,{status:404});
    const pass=await crypto.subtle.verify('HMAC',k,signature,encoder.encode('pin:'+(typeof pin==='string'&&/^\d{4}$/.test(pin)?pin:'invalid')));
    const fresh=pass?hex(crypto.getRandomValues(new Uint8Array(32))):null;
    const freshId=fresh?await hash(fresh):null;
    return json(this.ctx.storage.transactionSync(()=>{
      this.sql.exec('DELETE FROM attempts WHERE at<=?',t-DAY);
      const failures=this.sql.exec('SELECT at FROM attempts WHERE at>? ORDER BY at',t-DAY).toArray().map(row=>row.at);
      const recent=failures.filter(x=>x>t-SHORT);
      const delay=Math.max(0,failures.length>=10?failures.at(-10)+DAY-t:0,recent.length>=5?recent.at(-5)+SHORT-t:0);
      if(delay)return {wait:Math.ceil(delay/1000)};
      if(!pass){this.sql.exec('INSERT INTO attempts VALUES (?)',t);return {denied:true};}
      this.sql.exec('DELETE FROM sessions WHERE expires<=? OR version<>?',t,version);
      if(id)this.sql.exec('DELETE FROM sessions WHERE id=?',id);
      this.sql.exec('INSERT INTO sessions VALUES (?,?,?)',freshId,t+AGE,version);
      return {token:fresh};
    }));
  }
}
async function access(env,path,body){
  const obj=env.ACCESS_CONTROL.get(env.ACCESS_CONTROL.idFromName('woobzy-faro'));
  const r=await obj.fetch('https://access.internal'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!r.ok)throw Error('Unavailable access store');
  return r.json();
}
export default {
  async fetch(request,env){
    try{
      const url=new URL(request.url),path=url.pathname,method=request.method;
      const local=env.WOOBZY_LOCAL_TEST==='1'&&['127.0.0.1','localhost'].includes(url.hostname)&&url.protocol==='http:';
      const name=local?devPrefix:prefix;
      if(!configured(env)||(!local&&url.protocol!=='https:'))return reply(503,'O acesso privado ainda não está configurado.');
      if(method==='POST'&&(path==='/entrar'||path==='/sair')){
        if(request.headers.get('Origin')!==url.origin)return reply(403,'Pedido não aceite.');
        const token=sessionToken(request,name);
        if(path==='/sair'){
          await access(env,path,{token});
          return reply(303,null,{Location:'/entrar','Set-Cookie':cookie(name,'',0,local),'Clear-Site-Data':'"cache"'});
        }
        if(!(request.headers.get('Content-Type')||'').startsWith('application/x-www-form-urlencoded'))return reply(415);
        const data=await readBounded(request.body,128);
        const pins=new URLSearchParams(data||'').getAll('pin');
        const result=await access(env,path,{pin:pins.length===1?pins[0]:null,token});
        if(result.wait)return loginResponse(429,'Demasiadas tentativas. Volta a tentar mais tarde.',{'Retry-After':String(result.wait)});
        if(!result.token)return loginResponse(401,'Não foi possível iniciar sessão. Confirma o PIN.');
        return reply(303,null,{Location:'/','Set-Cookie':cookie(name,result.token,AGE/1000,local)});
      }
      if(method!=='GET'&&method!=='HEAD')return reply(405,null,{Allow:'GET, HEAD, POST'});
      if(path==='/entrar')return loginResponse(200,'',{},method);
      const isMain=path==='/'||path==='/index.html';
      const isRequests=path==='/pedidos'||path==='/pedidos/';
      const token=sessionToken(request,name);
      if(!token||!(await access(env,'/sessao',{token})).valid){
        if(isMain||isRequests)return reply(303,null,{Location:'/entrar'});
        return reply(401);
      }
      if(path==='/sessao')return reply(204);
      if(path==='/plano-privado.json'){
        const data=await planData(env);
        return reply(200,method==='HEAD'?null:JSON.stringify(data),{'Content-Type':'application/json; charset=utf-8'});
      }
      if(isRequests)return reply(303,null,{Location:'/#pedidos'});
      if(!isMain&&!/^\/(?:src\/[a-zA-Z0-9_.-]+\.js|assets\/[a-zA-Z0-9_.-]+\.(?:png|svg|woff|webp)|pedidos\/painel\.(?:css|js)|styles\.css|ui\.css|app\.webmanifest)$/.test(path))return reply(404);
      const target=new URL(isMain?'/index.html':path,url);
      const response=await env.ASSETS.fetch(new Request(target,{method:isMain?'GET':method}));
      if(!response.ok)return reply(response.status);
      const body=isMain?(method==='HEAD'?null:(await response.text()).replace('<head>','<head><meta name="woobzy-private" content="1"><meta name="robots" content="noindex,nofollow">')):response.body;
      const headers=new Headers(response.headers);
      for(const [k,v] of Object.entries(sec))headers.set(k,v);
      headers.delete('etag');headers.delete('last-modified');
      if(isMain)headers.delete('content-length');
      return new Response(body,{status:response.status,headers});
    }catch{
      return reply(503,'Serviço temporariamente indisponível.');
    }
  }
};
