import {syncSiteSelects} from '../src/ui-select.js';
import {shift, matchTerms} from '../src/model.js';
import {empty, html as escape, icon, metric as counter} from '../src/ui.js';

const closed=r=>['Resolvido','Cancelado'].includes(r.status);
const late=(r,d)=>!closed(r)&&Boolean(r.due)&&r.due<d;

export function requestMatches(row,query) {
  const q=String(query??'').trim();
  const digits=value=>String(value??'').replace(/\D/g,'');
  const phone=digits(row.phone);
  if (digits(q).length>=3 && /^[+\d\s()-]+$/.test(q) && phone.includes(digits(q))) return true;
  return matchTerms(q,[row.name,row.phone,phone,row.email,row.subject,row.reference,row.owner,row.zone,row.status,row.priority,row.category]);
}

export function requestPeriod(r,today) {
  if(closed(r))return 'closed';
  if(late(r,today))return 'late';
  if(r.due===today)return 'today';
  return 'open';
}

export function requestEntry(r,today){
  const phone=r.phone.replace(/[^\d+]/g,'');
  const due=r.due?r.due.split('-').reverse().join('/'):'Sem prazo';
  const period=requestPeriod(r,today);
  const timing=period==='late'?'Em atraso · ':period==='today'?'Hoje · ':
    period==='open'&&r.due===shift(today,1)?'Amanhã · ':'';
  const status=closed(r)?(r.status==='Resolvido'?'green':''):'neutral';
  const priority=r.priority==='Urgente'?'red':r.priority==='Alta'?'amber':'';
  return `<article class="ped-entry" data-period="${period}">
    <div class="ped-details">
      <div class="tags">
        <span class="badge ${status}">${escape(r.status)}</span>
        <span class="badge ${priority}">${icon('Flag',13)}${escape(r.priority)}</span>
      </div>
      <h3>${escape(r.subject)}</h3>
      <p><b>${escape(r.name)}</b> · ${escape(r.owner)}${r.zone?' · '+escape(r.zone):''}</p>
    </div>
    <div class="ped-next">
      <strong>${icon('CalendarDays',16)}${timing}${escape(due)}</strong>
      ${r.next?`<p>${escape(r.next)}</p>`:''}
    </div>
    <div class="ped-contact">
      ${/^\+?\d{6,15}$/.test(phone)?`<a href="tel:${escape(phone)}" class="icon-btn" title="Ligar" aria-label="Ligar a ${escape(r.name)}">${icon('Phone',18)}</a>`:''}
      ${r.email?`<a href="mailto:${escape(encodeURIComponent(r.email))}" class="icon-btn" title="Email" aria-label="Email para ${escape(r.name)}">${icon('Mail',19)}</a>`:''}
      <button type="button" class="btn secondary" data-edit="${escape(r.id)}">Abrir ficha${icon('ChevronRight',15)}</button>
    </div>
  </article>`;
}

export function createRequests(template,notify) {
const element=document.createElement('div');
element.className='pedidos';
element.append(template.content.cloneNode(true));
const $ = s=>element.querySelector(s);
let leavePending=false,dirty=false;
const form=$('#request'), modal=$('#edit'), gate=$('#gate'), keyName='woobzy-faro.pedidos.cofre.v1';
const values={status:['Novo','Em tratamento','A aguardar cliente','A aguardar fornecedor','Resolvido','Cancelado'],priority:['Normal','Alta','Urgente'],category:['Informação','Orçamento','Disponibilidade','Pós-venda','Outro']};
const fields=['name','phone','email','subject','category','reference','owner','zone','status','priority','due','next','notes'];
const limits=[100,32,120,130,45,64,90,60,45,45,10,180,2000];
const clock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Lisbon',year:'numeric',month:'2-digit',day:'2-digit'});

const fill=(node,list)=>list.forEach(v=>node.add(new Option(v,v)));
let rows=[],key,salt,saved,editId,metric='',busy=false,timeout;
const encode=a=>btoa(Array.from(new Uint8Array(a),x=>String.fromCharCode(x)).join(''));
const decode=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
const utf=new TextEncoder(), decoder=new TextDecoder();
const deviceName=keyName+".device";
const deviceReady=()=>Boolean(window.isSecureContext && window.PublicKeyCredential && navigator.credentials?.create && navigator.credentials?.get);
async function derive(pass,s,extractable=false){
  const material=await crypto.subtle.importKey('raw',utf.encode(pass),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:s,iterations:600000},material,{name:'AES-GCM',length:256},extractable,['encrypt','decrypt']);
}
function deviceSettings(box){
  try{
    const entry=JSON.parse(localStorage.getItem(deviceName));
    return box?.v===1&&entry?.v===1&&entry.vaultSalt===box.salt?entry:null;
  }catch{return null;}
}
async function prfKey(credential,usage){
  const first=credential?.getClientExtensionResults()?.prf?.results?.first;
  const flags=credential?.response?.authenticatorData;
  if(!first||first.byteLength!==32||(flags&&!(new Uint8Array(flags)[32]&4)))throw Error('PRF unavailable');
  return crypto.subtle.importKey('raw',first,'AES-GCM',false,[usage]);
}
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const deviceDetails=(id,input)=>navigator.credentials.get({publicKey:{
  challenge:random(32),rpId:location.hostname,timeout:60000,userVerification:'required',
  allowCredentials:[{type:'public-key',id}],extensions:{prf:{eval:{first:input}}}
}});
async function enrollDevice(extractable,box){
  const input=random(32);
  const c=await navigator.credentials.create({publicKey:{
    challenge:random(32),rp:{name:'WoobzY Faro',id:location.hostname},
    user:{id:random(32),name:'cofre-local-woobzy',displayName:'Cofre local do WoobzY'},
    pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],
    authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'required',userVerification:'required'},
    attestation:'none',timeout:60000,extensions:{prf:{eval:{first:input}}}
  }});
  if(!c||c.getClientExtensionResults()?.prf?.enabled!==true)throw Error('PRF unavailable');
  // Always verify that authentication returns the PRF, even if creation did.
  const asserted=await deviceDetails(c.rawId,input);
  if(!asserted||encode(asserted.rawId)!==encode(c.rawId))throw Error('Credential mismatch');
  const wrapper=await prfKey(asserted,'wrapKey'),iv=random(12);
  const wrapped=await crypto.subtle.wrapKey('raw',extractable,wrapper,{name:'AES-GCM',iv,additionalData:utf.encode(box.salt)});
  if(localStorage.getItem(keyName)!==saved)throw Error('Vault changed');
  localStorage.setItem(deviceName,JSON.stringify({v:1,vaultSalt:box.salt,id:encode(c.rawId),input:encode(input),iv:encode(iv),wrapped:encode(wrapped)}));
}
async function readBox(box){
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(box.iv)},key,decode(box.cipher));
  const decoded=JSON.parse(decoder.decode(plain));
  if(!Array.isArray(decoded))throw Error('Invalid vault');
  rows=decoded;
}
function showOpen(){
  gate.hidden=true;$('#actions').hidden=$('#board').hidden=false;render();resetTimer();if(element.isConnected)$('#new').focus();
}
function busyState(on){
  busy=on;
  $('#unlock').setAttribute('aria-busy',String(on));
  ['#enter','#device-open','#device-enable','#device-disable'].forEach(sel=>$(sel).disabled=on);
  if(!on&&leavePending){leavePending=false;lock(true);}
}
$('#device-open').onclick=async()=>{
  if(busy||!deviceReady())return;
  busyState(true);$('#message').textContent='';
  try{
    saved=localStorage.getItem(keyName);
    const box=JSON.parse(saved),entry=deviceSettings(box);
    if(!entry)throw Error('No device');
    const asserted=await deviceDetails(decode(entry.id),decode(entry.input));
    if(!asserted||encode(asserted.rawId)!==entry.id)throw Error('Credential mismatch');
    const wrapper=await prfKey(asserted,'unwrapKey');
    key=await crypto.subtle.unwrapKey('raw',decode(entry.wrapped),wrapper,{name:'AES-GCM',iv:decode(entry.iv),additionalData:utf.encode(box.salt)},'AES-GCM',false,['encrypt','decrypt']);
    if(localStorage.getItem(keyName)!==saved)throw Error('Vault changed');
    salt=decode(box.salt);await readBox(box);showOpen();
  }catch{
    key=null;salt=null;rows=[];
    $('#message').textContent='O dispositivo não abriu o cofre. Podes usar a frase-passe.';
  }finally{busyState(false);}
};
async function commit(next){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,utf.encode(JSON.stringify(next)));
  if(localStorage.getItem(keyName)!==saved) throw Error('O cofre mudou noutra janela. Bloqueia e volta a abrir antes de guardar.');
  const raw=JSON.stringify({v:1,salt:encode(salt),iv:encode(iv),cipher:encode(cipher)});
  localStorage.setItem(keyName,raw);saved=raw;rows=next;
}
function reveal(visible){
  $('#pass').type=visible?'text':'password';
  $('#reveal').setAttribute('aria-pressed',String(visible));
}
$('#reveal').onclick=()=>reveal($('#pass').type==='password');
function mode(){
  let exists=false,entry=null;try{const raw=localStorage.getItem(keyName);exists=raw!==null;entry=deviceSettings(JSON.parse(raw));}catch{}
  const supported=exists&&deviceReady();
  $('#device-open').hidden=!(supported&&entry);
  $('#device-enable').hidden=!(supported&&!entry);
  $('#device-disable').hidden=!(supported&&entry);
  $('#device-hint').hidden=!supported;
  $('#gate-title').textContent=exists?'Abrir cofre local':'Criar cofre local';
  $('#enter').textContent=exists?'Abrir cofre':'Criar cofre';
  $('#pass-hint').textContent=exists?'Introduz a frase-passe que usaste para criar o cofre.':'Usa uma frase-passe única com pelo menos 12 caracteres.';
  $('#pass').autocomplete=exists?'current-password':'new-password';
}
function resetTimer(){clearTimeout(timeout);if(key)timeout=setTimeout(lock,5*60*1000);}
function lock(silent=false){
  $('#pass').value='';reveal(false);
  if(silent)$('#message').textContent='';
  if(busy){if(silent)leavePending=true;else resetTimer();return;}
  if(!key)return;
  if(modal.open)modal.close();form.reset();$('#history').replaceChildren();$('#edit-error').textContent='';
  clearFilters();
  $('#toggle-ped').setAttribute('aria-expanded','false');
  $('#list').replaceChildren();$('#metrics').replaceChildren();$('#count').textContent='';
  key=null;salt=null;saved=null;rows=[];editId=null;clearTimeout(timeout);
  $('#actions').hidden=$('#board').hidden=true;gate.hidden=false;mode();
  if(!silent&&element.isConnected){notify('Cofre bloqueado.');$('#pass').focus();}
}
$('#unlock').addEventListener('submit',async e=>{
  e.preventDefault();if(busy)return;const action=e.submitter?.id;busyState(true);$('#message').textContent='';
  const input=$('#pass');const pass=input.value;input.value='';reveal(false);
  try{
    saved=localStorage.getItem(keyName);
    const box=saved?JSON.parse(saved):null;
    if(box?.v!==1&&box)throw Error();
    salt=box?decode(box.salt):crypto.getRandomValues(new Uint8Array(16));
    key=await derive(pass,salt);
    if(box)await readBox(box);else await commit([]);
    if(action==='device-enable'&&box&&deviceReady()){
      try{
        await enrollDevice(await derive(pass,salt,true),box);
        if(!leavePending)notify('Desbloqueio do dispositivo ativado. Mantém a frase-passe como alternativa.');
      }catch{
        if(!leavePending)notify('Não foi possível ativar neste navegador. O cofre continua a abrir com a frase-passe.');
      }
    }
    if(action==='device-disable'){
      localStorage.removeItem(deviceName);
      if(!leavePending)notify('Desbloqueio do dispositivo desativado neste navegador.');
    }
    showOpen();
  }catch{
    key=null;salt=null;rows=[];
    $('#message').textContent='Não foi possível abrir o cofre. Confirma a frase-passe e se o navegador permite guardar dados.';
    if(element.isConnected)input.focus();
  }finally{busyState(false);}
});
for(const evt of ['pointerdown','keydown','input'])document.addEventListener(evt,resetTimer,{passive:true});
window.addEventListener('storage',e=>{if(e.key===keyName&&!busy){lock();mode();}});
$('#lock').onclick=()=>lock();
for(const k of Object.keys(values))fill(form.elements.namedItem(k),values[k]);
fill($('#status-filter'),values.status);fill($('#priority-filter'),values.priority);
const get=(id)=>rows.find(r=>r.id===id);
$('#toggle-ped').onclick=()=>{
  const toggle=$('#toggle-ped');
  toggle.setAttribute('aria-expanded',String(toggle.getAttribute('aria-expanded')!=='true'));
};
function clearFilters(){
  metric='';
  for(const name of ['#ped-query','#priority-filter','#status-filter']) $(name).value='';
  syncSiteSelects(element);
}
$('#reset-ped').onclick=()=>{
  clearFilters();
  render();
  $('#ped-query').focus();
};
function render(){
  const today=clock.format(new Date());const q=$('#ped-query').value.trim();
  const s=$('#status-filter').value,p=$('#priority-filter').value;
  const overdue=rows.filter(r=>late(r,today)).length,pending=rows.filter(r=>!closed(r)).length;
  const dueToday=rows.filter(r=>requestPeriod(r,today)==='today').length;
  const counts=[
    ['','Total',rows.length,'Contact','plain'],
    ['open','Abertos',pending,'Clock3','coal'],
    ['today','Hoje',dueToday,'CalendarDays','sun'],
    ['late','Em atraso',overdue,'TriangleAlert','scarlet']
  ];
  $('#metrics').innerHTML=counts.map(([k,v,n,ic,color])=>
    counter(v,ic,n,color,`data-metric="${k}" aria-pressed="${k===metric}"`)).join('');
  $('#reset-ped').hidden=!(s||p||q||metric);
  $('#toggle-ped').classList.toggle('active',Boolean(s||p));
  $('#toggle-ped').setAttribute('aria-label',s||p?'Filtros de pedidos ativos':'Filtrar pedidos');
  const results=rows.filter(r=>
    (!s||r.status===s)&&(!p||r.priority===p)&&
    (!metric||(metric==='open'?!closed(r):requestPeriod(r,today)===metric))&&
    requestMatches(r,q)
  ).sort((a,b)=>
    Number(closed(a))-Number(closed(b))||Number(late(b,today))-Number(late(a,today))||
    Number(requestPeriod(b,today)==='today')-Number(requestPeriod(a,today)==='today')||
    values.priority.indexOf(b.priority)-values.priority.indexOf(a.priority)||
    (a.due||'9999').localeCompare(b.due||'9999')||b.updated.localeCompare(a.updated));
  const total=rows.length+(rows.length===1?' pedido':' pedidos');
  $('#count').textContent=results.length===rows.length?total:results.length+' de '+total;
  $('#list').innerHTML=results.length?results.map(r=>requestEntry(r,today)).join(''):
    rows.length?empty('SearchX','Sem resultados','Experimenta outro nome ou limpa os filtros.'):
      empty('Contact','Ainda sem pedidos','Escolhe «Novo pedido» para registar o primeiro contacto.');
}
for(const s of ['#ped-query','#status-filter','#priority-filter'])$(s).addEventListener('input',render);
$('#metrics').onclick=e=>{const b=e.target.closest('[data-metric]');if(!b)return;metric=metric===b.dataset.metric?'':b.dataset.metric;render();[...$('#metrics').children].find(x=>x.dataset.metric===b.dataset.metric)?.focus();};
function updateRequired(){
  const required=!closed({status:form.elements.namedItem('status').value});
  for(const field of ['due','next']) form.elements.namedItem(field).required=required;
}
form.elements.namedItem('status').addEventListener('change',updateRequired);
function show(row){
  form.reset();dirty=false;$('#save').disabled=false;$('#ped-discard').hidden=true;$('#ped-delete-panel').hidden=true;editId=row?.id??null;$('#edit-error').textContent='';
  $('#edit-title').textContent=row?'Ficha do pedido':'Novo pedido';$('#delete').hidden=!row;
  const hist=$('#history');
  hist.innerHTML=row?.history?.length?'<h3>Histórico</h3><ul>'+row.history.slice().reverse().map(h=>'<li><time>'+escape(new Date(h.at).toLocaleString('pt-PT',{timeZone:'Europe/Lisbon'}))+'</time> · '+escape(h.text)+'</li>').join('')+'</ul>':'';
  if(row)for(const k of fields)form.elements.namedItem(k).value=row[k]??'';
  updateRequired();
  syncSiteSelects(element);
  modal.showModal();modal.scrollTop=0;form.elements.namedItem('name').focus({preventScroll:true});
}
$('#new').onclick=()=>show();
$('#list').onclick=e=>{const b=e.target.closest('[data-edit]');if(b){const row=get(b.dataset.edit);if(row)show(row);}};
form.addEventListener('input',()=>{dirty=true;});
for(const shortcut of form.querySelectorAll('[data-due]'))shortcut.onclick=()=>{
  const due=form.elements.namedItem('due');
  due.value=shift(clock.format(new Date()),Number(shortcut.dataset.due));
  due.dispatchEvent(new Event('input',{bubbles:true}));
};
function closeEdit(){
  if(busy)return;
  if(!$('#ped-delete-panel').hidden){cancelDelete();return;}
  if(!dirty){modal.close();return;}
  $('#ped-discard').hidden=false;
  modal.scrollTop=0;
  $('#ped-stay').focus();
}
$('#close').onclick=closeEdit;
$('#ped-stay').onclick=()=>{$('#ped-discard').hidden=true;$('#close').focus();};
$('#ped-exit').onclick=()=>{if(!busy)modal.close();};
modal.addEventListener('cancel',e=>{e.preventDefault();closeEdit();});
async function change(next,message){
  modal.setAttribute('aria-busy','true');
  busy=true;$('#save').disabled=$('#delete').disabled=$('#ped-delete-confirm').disabled=true;
  try{await commit(next);modal.close();render();notify(message);$('#new').focus();}
  catch(e){$('#edit-error').textContent=e?.message||'O pedido não foi guardado. Tenta novamente.';}
  finally{modal.removeAttribute('aria-busy');busy=false;$('#delete').disabled=$('#ped-delete-confirm').disabled=false;$('#save').disabled=!$('#ped-delete-panel').hidden;if(leavePending){leavePending=false;lock(true);}}
}
form.onsubmit=async e=>{
  e.preventDefault();if(busy||!key||!$('#ped-delete-panel').hidden)return;
  const data=new FormData(form);const row=Object.fromEntries(fields.map((k,i)=>[k,String(data.get(k)??'').trim().slice(0,limits[i])]));
  if(!row.name||!row.subject||!row.owner){$('#edit-error').textContent='Preenche o nome, o assunto e o responsável.';return;}
  if(!closed(row)&&(!row.next||!row.due)){$('#edit-error').textContent='Um pedido aberto precisa de próxima ação e prazo.';return;}
  const old=get(editId),at=new Date().toISOString();
  const note=String(data.get('followup')??'').trim().slice(0,350);
  const event=old?(old.status!==row.status?old.status+' → '+row.status:'Ficha atualizada'):'Pedido criado';
  const record={...row,id:old?.id??crypto.randomUUID(),created:old?.created??at,updated:at,history:[...(old?.history??[]),{at,text:event+(note?' · '+note:'')}]};
  await change(old?rows.map(r=>r.id===old.id?record:r):[...rows,record],'Pedido guardado neste dispositivo.');
};
function cancelDelete(){
  if(busy)return;
  $('#ped-delete-panel').hidden=true;
  $('#save').disabled=false;
  $('#delete').focus();
}
$('#delete').onclick=()=>{
  if(busy||!key||!editId)return;
  $('#ped-delete-panel').hidden=false;
  $('#save').disabled=true;
  $('#ped-delete-cancel').focus();
};
$('#ped-delete-cancel').onclick=cancelDelete;
$('#ped-delete-confirm').onclick=()=>{
  if(!busy&&key&&editId&&!$('#ped-delete-panel').hidden)
    void change(rows.filter(r=>r.id!==editId),'Pedido eliminado.');
};
mode();

return {
  element,leave:()=>lock(true),isOpen:()=>Boolean(key)&&gate.hidden,showNew:()=>show(),
  refreshDay:()=>{if(key&&!gate.hidden)render();}
};
}
