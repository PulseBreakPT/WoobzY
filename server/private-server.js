import http from 'node:http';
import {randomBytes,timingSafeEqual,createHmac,createHash} from 'node:crypto';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {parseOpportunityPlan} from '../src/opportunities.js';

const project=fileURLToPath(new URL('../',import.meta.url));
const HOUR=3_600_000, SESSION=8*HOUR, SHORT=30*60_000, DAY=24*HOUR;
const prodCookie='__Host-woobzy-session', devCookie='woobzy-local-test';
const digest=token=>createHash('sha256').update(token).digest('hex');
const typed=Object.freeze({
  html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',
  svg:'image/svg+xml',webp:'image/webp',png:'image/png',woff:'font/woff',webmanifest:'application/manifest+json'
});
const security={
  'Cache-Control':'private, no-store, max-age=0',
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'Referrer-Policy':'same-origin',
  'X-Robots-Tag':'noindex, nofollow, noarchive',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; worker-src 'none'"
};
const errorText='Não foi possível iniciar sessão. Confirma o PIN.';
const loginPage=(message='')=>`<!doctype html><html lang="pt-PT"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Entrar · WoobzY Faro</title><style>
:root{color-scheme:light dark;font:16px system-ui;--paper:#fff;--ink:#17202a;--bg:#f4f6f8;--edge:#dadee5}
@media(prefers-color-scheme:dark){:root{--paper:#19222e;--ink:#f7f8fb;--bg:#0e151f;--edge:#384654}}
*{box-sizing:border-box}body{display:grid;margin:0;padding:24px;min-height:100dvh;place-items:center;background:var(--bg);color:var(--ink)}main{width:min(100%,390px);padding:26px;background:var(--paper);border:1px solid var(--edge);border-radius:18px}h1{margin:0 0 6px}label,input,button{display:block;width:100%}input,button{min-height:52px;font:inherit;border-radius:10px;padding:8px 12px}input{margin-top:5px;border:1px solid var(--edge)}button{margin-top:14px;border:0;background:#c01826;color:#fff;font-weight:700;cursor:pointer}small{display:block;margin-top:12px}input:focus-visible,button:focus-visible{outline:2px solid #3476cf;outline-offset:3px}
</style></head><body><main><h1>WoobzY Faro</h1><p>Painel privado da loja.</p>
<form action="/entrar" method="post"><label for="pin">PIN de 4 dígitos</label><input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required autocomplete="off"><button type="submit">Entrar</button></form>
${message?'<p role="alert">'+message+'</p>':''}<small>O PIN é verificado no servidor. As tentativas são limitadas.</small></main></body></html>`;
function contentConfig(env) {
  const local=env.WOOBZY_LOCAL_TEST==='1';
  const display=env.WOOBZY_ORIGIN;
  const origin=new URL(display||'about:blank');
  if(origin.origin!==display||(!local&&origin.protocol!=='https:')||
    (local&&!['127.0.0.1','localhost'].includes(origin.hostname)))throw Error('Configura WOOBZY_ORIGIN com a origem HTTPS exata.');
  const pin=env.WOOBZY_PIN||'', pepper=env.WOOBZY_SERVER_SECRET||'';
  if(!/^\d{4}$/.test(pin)||pepper.length<32||!env.WOOBZY_STATE_DIR)throw Error('Falta configurar o PIN, segredo aleatório ou disco persistente.');
  const stateDir=resolve(env.WOOBZY_STATE_DIR);
  const planPath=env.WOOBZY_PLAN_FILE||'/etc/secrets/woobzy-plan.json';
  if(!existsSync(planPath))throw Error('Falta carregar o plano num Secret File do alojamento.');
  const parsed=parseOpportunityPlan(readFileSync(planPath,'utf8'));
  const plan=JSON.stringify({...parsed,entries:parsed.entries.map(row=>({...row,id:createHmac('sha256',pepper).update('opportunity:'+row.id).digest('hex').slice(0,32)}))});
  return {local,origin:display,pin,pepper,stateDir,plan};
}
const encodeCookie=(cookie,token='',seconds=0,local=false)=>
  cookie+'='+token+'; Path=/; Max-Age='+seconds+'; HttpOnly; SameSite=Strict'+(local?'':'; Secure');
function tokenFrom(req,cookie){
  const found=String(req.headers.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(cookie+'='));
  if(found.length!==1)return null;
  const token=found[0].slice(cookie.length+1);
  return /^[a-f0-9]{64}$/.test(token)?digest(token):null;
}
function staticFiles(){
  const files=new Map();
  for(const name of ['styles.css','ui.css','app.webmanifest','pedidos/painel.css','pedidos/painel.js'])files.set('/'+name,join(project,name));
  for(const folder of ['src','assets'])for(const item of readdirSync(join(project,folder),{withFileTypes:true})){
    if(item.isFile()&&/^[a-zA-Z0-9_.-]+$/.test(item.name)&&Object.hasOwn(typed,item.name.split('.').at(-1))){
      files.set('/'+folder+'/'+item.name,join(project,folder,item.name));
    }
  }
  return files;
}
function response(res,status,body='',headers={}){
  res.writeHead(status,{...security,...headers});res.end(body);
}
const html={'Content-Type':typed.html};
function pinForm(req){
  return new Promise((resolve,reject)=>{
    let bytes=0,raw='', exceeded=false;
    req.setEncoding('utf8');
    req.on('data',chunk=>{
      bytes+=Buffer.byteLength(chunk);
      if(bytes>128){exceeded=true;raw='';}
      else raw+=chunk;
    });
    req.on('error',reject);
    req.on('end',()=>{
      if(exceeded)return resolve(null);
      const fields=new URLSearchParams(raw);
      const pins=fields.getAll('pin');
      resolve(pins.length===1&&/^\d{4}$/.test(pins[0])?pins[0]:null);
    });
  });
}
export function createPrivateServer(env=process.env,clock=Date.now){
  const cfg=contentConfig(env);
  const cookie=cfg.local?devCookie:prodCookie;
  const db=new DatabaseSync(join(cfg.stateDir,'woobzy-access.sqlite'));
  const validatedPin=createHmac('sha256',cfg.pepper).update('pin:'+cfg.pin).digest();
  const version=createHmac('sha256',cfg.pepper).update('session-version:'+cfg.pin).digest('hex');
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=1000; CREATE TABLE IF NOT EXISTS attempts (at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS attempt_time ON attempts(at); CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, version TEXT NOT NULL);');
  const files=staticFiles();
  const main=readFileSync(join(project,'index.html'),'utf8').replace('<head>','<head><meta name="woobzy-private" content="1"><meta name="robots" content="noindex,nofollow">');
  const session=db.prepare('SELECT 1 FROM sessions WHERE id=? AND expires>? AND version=?');
  const drop=db.prepare('DELETE FROM sessions WHERE id=?');
  const expired=db.prepare('DELETE FROM sessions WHERE expires<=? OR version<>?');
  const create=db.prepare('INSERT INTO sessions VALUES (?,?,?)');
  const clearAttempts=db.prepare('DELETE FROM attempts WHERE at<=?');
  const listAttempts=db.prepare('SELECT at FROM attempts WHERE at>? ORDER BY at');
  const failed=db.prepare('INSERT INTO attempts VALUES (?)');
  function login(req,res,pin){
    const t=clock();
    db.exec('BEGIN IMMEDIATE');
    let retry=0, pass=false, fresh='';
    try{
      clearAttempts.run(t-DAY);
      const attempts=listAttempts.all(t-DAY).map(x=>x.at);
      const recent=attempts.filter(x=>x>t-SHORT);
      if(attempts.length>=10)retry=Math.max(retry,attempts[attempts.length-10]+DAY-t);
      if(recent.length>=5)retry=Math.max(retry,recent[recent.length-5]+SHORT-t);
      if(!retry){
        const input=createHmac('sha256',cfg.pepper).update('pin:'+(pin??'invalid')).digest();
        pass=timingSafeEqual(input,validatedPin);
        if(pass){
          expired.run(t,version);
          const old=tokenFrom(req,cookie);if(old)drop.run(old);
          fresh=randomBytes(32).toString('hex');
          create.run(digest(fresh),t+SESSION,version);
        }else failed.run(t);
      }
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    if(retry)return response(res,429,loginPage('Demasiadas tentativas. Volta a tentar mais tarde.'),{...html,'Retry-After':String(Math.ceil(retry/1000))});
    if(!pass)return response(res,401,loginPage(errorText),html);
    response(res,303,'',{Location:'/', 'Set-Cookie':encodeCookie(cookie,fresh,SESSION/1000,cfg.local)});
  }
  const server=http.createServer(async(req,res)=>{
    try{
      const path=(req.url||'').split('?',1)[0], method=req.method;
      if(path==='/saude'&&(method==='HEAD'||method==='GET'))return response(res,204);
      if(method==='POST'&&(path==='/entrar'||path==='/sair')){
        if(req.headers.origin!==cfg.origin)return response(res,403,'Pedido não aceite.');
        if(path==='/entrar'){
          if(!String(req.headers['content-type']||'').startsWith('application/x-www-form-urlencoded'))return response(res,415);
          return login(req,res,await pinForm(req));
        }
        const token=tokenFrom(req,cookie);if(token)drop.run(token);
        return response(res,303,'',{Location:'/entrar','Set-Cookie':encodeCookie(cookie,'',0,cfg.local),'Clear-Site-Data':'"cache"'});
      }
      if(method!=='GET'&&method!=='HEAD')return response(res,405,'',{Allow:'GET, HEAD, POST'});
      if(path==='/entrar')return response(res,200,method==='HEAD'?'':loginPage(),html);
      const id=tokenFrom(req,cookie), valid=id&&session.get(id,clock(),version);
      if(!valid){
        if(path==='/'||path==='/index.html'||path==='/pedidos'||path==='/pedidos/')return response(res,303,'',{Location:'/entrar'});
        return response(res,401);
      }
      if(path==='/sessao')return response(res,204);
      if(path==='/plano-privado.json')return response(res,200,method==='HEAD'?'':cfg.plan,{'Content-Type':'application/json; charset=utf-8'});
      if(path==='/pedidos'||path==='/pedidos/')return response(res,303,'',{Location:'/#pedidos'});
      if(path==='/'||path==='/index.html')return response(res,200,method==='HEAD'?'':main,html);
      const file=files.get(path);
      if(!file)return response(res,404);
      const ext=path.split('.').at(-1);
      return response(res,200,method==='HEAD'?'':readFileSync(file),{'Content-Type':typed[ext]});
    }catch{
      if(!res.headersSent)response(res,503,'Serviço temporariamente indisponível.');
      else res.end();
    }
  });
  server.requestTimeout=12_000;
  server.headersTimeout=8_000;
  server.on('close',()=>db.close());
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const port=Number(process.env.PORT)||10000;
    createPrivateServer().listen(port,process.env.WOOBZY_LOCAL_TEST==='1'?'127.0.0.1':'0.0.0.0');
  }catch(error){console.error(error.message);process.exitCode=1;}
}
