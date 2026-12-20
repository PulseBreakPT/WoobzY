import {html as esc, icon} from './ui.js';
import {matchTerms, now, validDate} from './model.js';

const key='woobzy.faro.oportunidades.v1';
const privateMarks='woobzy.faro.oportunidades.estados.v1';
export const OP_LIMIT=500;
const packSize=512_000;
const empty=()=>({plan:null,marks:{}});
const defaults={query:'',category:'',month:'',basis:'orderDate',state:''};
const filter={...defaults};
const progressStates={pending:'Por encomendar',ordered:'Encomendada',received:'Stock recebido'};
const months=new Intl.DateTimeFormat('pt-PT',{month:'long',year:'numeric',timeZone:'UTC'});
const markFor=(marks,id)=>Object.hasOwn(marks,id)?marks[id]:'';
const dateText=x=>x ? x.split('-').reverse().join('/') : 'Por confirmar';
const niceMonth=x=>months.format(new Date(x+'-01T12:00Z'));

export function parseOpportunityPlan(raw) {
  if(typeof raw!=='string'||raw.length>packSize)throw Error('O ficheiro excede o tamanho permitido.');
  let obj;
  try {obj=JSON.parse(raw);} catch {throw Error('O ficheiro não é um plano JSON válido.');}
  if(!obj||obj.version!==1||!Number.isInteger(obj.year)||obj.year<2000||obj.year>2100||
    !Array.isArray(obj.entries)||obj.entries.length<1||obj.entries.length>OP_LIMIT)throw Error('Formato de plano inválido.');
  const used=new Set();
  const entries=obj.entries.map(row=>{
    if(!row||typeof row.id!=='string'||!/^[-a-z0-9]{1,60}$/i.test(row.id)||used.has(row.id)||
      typeof row.category!=='string'||row.category.trim().length<1||row.category.length>80||
      typeof row.topic!=='string'||row.topic.trim().length<1||row.topic.length>170||
      !validDate(row.orderDate)||Number(row.orderDate.slice(0,4))!==obj.year||!validDate(row.documentDate)||
      !Number.isInteger(row.week)||row.week<1||row.week>53||!Number.isInteger(row.page)||row.page<1||row.page>999||
      !['review','planned'].includes(row.status)||
      (row.status==='review'?row.deliveryDate!==null:(!validDate(row.deliveryDate)||row.deliveryDate<row.orderDate||row.deliveryDate!==row.documentDate)))
      throw Error('O plano contém datas ou registos inválidos.');
    used.add(row.id);
    const {id,topic,category,orderDate,deliveryDate,documentDate,week,status,page}=row;
    return {id,topic:topic.trim(),category:category.trim(),orderDate,deliveryDate,documentDate,week,status,page};
  });
  return {version:1,year:obj.year,entries};
}
export function opportunityRows(plan,filters,marks={},today=now().date) {
  const basis=filters.basis==='deliveryDate'?'deliveryDate':'orderDate';
  const date=row=>row[basis]||'';
  return plan.entries.filter(r=>
    (!filters.category||r.category===filters.category)&&
    (!filters.month||date(r).slice(0,7)===filters.month)&&
    (!filters.state||
      (filters.state==='review'?r.status==='review':
       filters.state==='late'?r.status!=='review'&&!markFor(marks,r.id)&&r.orderDate<today:
       r.status!=='review'&&(markFor(marks,r.id)||'pending')===filters.state))&&
    matchTerms(filters.query,[r.topic,r.category,r.orderDate,r.deliveryDate,dateText(r.orderDate),dateText(r.deliveryDate)])
  ).sort((a,b)=>(date(a)||'9999-12-31').localeCompare(date(b)||'9999-12-31')||a.topic.localeCompare(b.topic,'pt'));
}
function read() {
  const raw=localStorage.getItem(key);
  if(!raw)return empty();
  const data=JSON.parse(raw);
  if(!data.plan)return empty();
  const plan=parseOpportunityPlan(JSON.stringify(data.plan));
  const marks={};
  for(const entry of plan.entries){
    const value=markFor(data.marks??{},entry.id);
    if(entry.status==='planned'&&['ordered','received'].includes(value))marks[entry.id]=value;
  }
  return {plan,marks};
}
const btn=(action,text,classes='secondary')=>'<button type="button" class="btn '+classes+'" data-op-action="'+action+'">'+esc(text)+'</button>';
const options=(items,selected)=>items.map(([id,n])=>'<option value="'+esc(id)+'" '+(id===selected?'selected':'')+'>'+esc(n)+'</option>').join('');
const field=(key,caption,items)=>'<label>'+caption+'<select data-op-filter="'+key+'">'+options(items,filter[key])+'</select></label>';
const directive=(date,caption)=>'<div><dt>'+caption+'</dt><dd>'+(date?'<time datetime="'+date+'">'+dateText(date)+'</time>':'Por confirmar')+'</dd></div>';
function listing(plan,rows,marks,today){
  if(!rows.length)return '<p class="op-none">Nenhuma oportunidade corresponde aos filtros.</p>';
  return rows.map(row=>{
    const review=row.status==='review', mark=markFor(marks,row.id)||'pending';
    const late=!review&&mark==='pending'&&row.orderDate<today;
    return '<article class="card op-entry"><div class="op-entry-top"><div><p class="muted">'+esc(row.category)+'</p><h3>'+esc(row.topic)+'</h3></div><span class="badge '+(review||late?'red':mark==='received'?'green':'neutral')+'">'+
      (review?'Confirmar data no PDF':late?'Prazo ultrapassado':progressStates[mark])+'</span></div>'+
      '<dl class="op-dates">'+directive(row.orderDate,'Limite de encomenda')+directive(row.deliveryDate,'Início MEA / limite do stock')+'</dl>'+
      '<p class="muted op-source">Semana '+row.week+' · pág. '+row.page+(review?' · PDF indica '+dateText(row.documentDate)+'; não usado como prazo.':'')+'</p>'+
      (review?'':'<div class="op-entry-actions" data-op-id="'+esc(row.id)+'">'+(mark==='pending'?btn('ordered','Marcar encomendada','text-btn'):mark==='ordered'?btn('received','Marcar stock recebido','text-btn'):'')+
      (mark!=='pending'?btn('pending','Repor estado','text-btn'):'')+'</div>')+'</article>';
  }).join('');
}
function updateList(host, data){
  const today=now().date;
  const list=host.querySelector('.op-list');
  if(!list||!data.plan)return;
  const rows=opportunityRows(data.plan,filter,data.marks,today);
  const ahead=data.plan.entries.filter(r=>r.status==='planned'&&!markFor(data.marks,r.id)&&r.orderDate>=today);
  const next=ahead.reduce((soon,r)=>!soon||r.orderDate<soon?r.orderDate:soon,'');
  const review=data.plan.entries.filter(r=>r.status==='review').length;
  host.querySelector('.op-counts').innerHTML=
    '<div class="coal"><small>Total do ano</small><strong>'+data.plan.entries.length+'</strong></div>'+
    '<div class="sun"><small>Próxima encomenda</small><strong>'+esc(next?dateText(next):'Sem prazos')+'</strong></div>'+
    '<div class="scarlet"><small>Datas por confirmar</small><strong>'+review+'</strong></div>';
  const total=data.plan.entries.length;
  host.querySelector('.op-status').textContent=rows.length+' de '+total+(total===1?' oportunidade':' oportunidades');
  host.querySelector('[data-op-action=reset]').hidden=Object.keys(defaults).every(key=>filter[key]===defaults[key]);
  list.innerHTML=listing(data.plan,rows,data.marks,today);
}
function picker(data){
  const basis=filter.basis;
  const pickMonths=[...new Set(data.plan.entries.map(x=>x[basis]?.slice(0,7)).filter(Boolean))].sort();
  if(filter.month&&!pickMonths.includes(filter.month))filter.month='';
  const categories=[...new Set(data.plan.entries.map(x=>x.category))].sort((a,b)=>a.localeCompare(b,'pt'));
  if(filter.category&&!categories.includes(filter.category))filter.category='';
  return field('category','Secção',[['','Todas as secções'],...categories.map(x=>[x,x])])+
    field('basis','Calendário por',[['orderDate','Limite de encomenda'],['deliveryDate','Início MEA / stock']])+
    field('month','Mês',[['','Todos os meses'],...pickMonths.map(x=>[x,niceMonth(x)])])+
    field('state','Estado',[['','Todos os estados'],...Object.entries(progressStates),['late','Prazo ultrapassado'],['review','Data por confirmar']]);
}
function draw(host,data,message='',protectedPlan=false){
  const upload=`<label class="btn primary op-import">${icon('Upload')}<span>Importar plano JSON</span>
      <input type="file" accept=".json,application/json" data-op-file></label>`;
  const manage=`<details><summary>Gerir dados locais</summary>
      <p class="muted">O plano e os estados ficam neste navegador. Mantém o ficheiro original para voltar a importar.</p>
      <div class="op-entry-actions">${upload}${btn('clear','Remover plano local','danger-link')}</div>
    </details>`;
  const title=data.plan?'Plano anual '+data.plan.year:'Importar plano de oportunidades';
  const info=data.plan?'':'<p class="muted">Consulta os prazos de encomenda, o início MEA e a entrada de stock. O ficheiro fica apenas neste navegador.</p>';
  host.innerHTML=`<section class="card op-welcome${data.plan?' compact':''}">
    <div><h2>${title}</h2>${info}</div>
    ${protectedPlan?'':data.plan?manage:upload}
    <p class="op-message" role="status">${esc(message)}</p>
  </section>`;
  if(!data.plan)return;
  host.insertAdjacentHTML('beforeend',`<div class="op-counts"></div>
    <section class="card op-filter">
      <h2>Consultar <b>oportunidades</b></h2>
      <label>Pesquisar <input type="search" class="op-search" value="${esc(filter.query)}" placeholder="Produto, secção ou data"></label>
      <div class="op-fields">${picker(data)}</div>
      <div class="op-status-line"><p class="muted op-status" role="status"></p>${btn('reset','Limpar filtros','text-btn')}</div>
    </section>
    <div class="op-list"></div>`);
  updateList(host,data);
}
export function mountOpportunities(host,privateHost=false){
  let data=empty(), loadingError='';
  try{if(!privateHost)data=read();}catch{loadingError='Não foi possível ler o plano guardado. Podes voltar a importar o ficheiro.';}
  let usingProtected=false;
  draw(host,data,loadingError);
  if(privateHost){
    host.setAttribute('aria-busy','true');
    host.querySelector('.op-welcome .muted').textContent='A consultar a sessão privada…';
    host.querySelector('.op-import').hidden=true;
    host.querySelector('.op-welcome h2').textContent='A carregar o plano anual';
    const target=host;
    async function readProtectedPlan(){
      try{
        const res=await fetch('/plano-privado.json',{cache:'no-store'});
        if(res.status===401){location.replace('/entrar');return;}
        if(!res.ok)throw Error();
        const plan=parseOpportunityPlan(await res.text());
        if(!target.isConnected)return;
        let previous={};try{previous=JSON.parse(localStorage.getItem(privateMarks)||'{}')??{};}catch{}
        const marks=Object.fromEntries(plan.entries.filter(x=>x.status==='planned'&&['ordered','received'].includes(markFor(previous,x.id))).map(x=>[x.id,previous[x.id]]));
        // A resposta privada não é guardada em texto no navegador.
        data={plan,marks};usingProtected=true;
        draw(host,data,'Plano da sessão privada. As marcações ficam neste navegador.',true);
      }catch{
        if(!target.isConnected)return;
        host.querySelector('.op-welcome h2').textContent='Plano indisponível';
        host.querySelector('.op-welcome .muted').textContent='Verifica a ligação e tenta novamente.';
        host.querySelector('.op-message').innerHTML=btn('retry','Tentar novamente');
      }finally{host.removeAttribute('aria-busy');}
    }
    host.addEventListener('click',event=>{
      if(!event.target.closest('[data-op-action="retry"]'))return;
      host.setAttribute('aria-busy','true');
      host.querySelector('.op-welcome h2').textContent='A carregar o plano anual';
      host.querySelector('.op-welcome .muted').textContent='A consultar a sessão privada…';
      host.querySelector('.op-message').replaceChildren();
      void readProtectedPlan();
    });
    void readProtectedPlan();
  }

  const message=text=>{
    const region=host.querySelector('.op-message');
    region.classList.add('error');
    region.textContent=text;
  };
  host.addEventListener('change',async e=>{
    const el=e.target;
    if(!privateHost&&el.matches('[data-op-file]')){
      const file=el.files[0];if(!file)return;
      try{
        if(file.size>packSize)throw Error('O ficheiro excede o tamanho permitido.');
        const plan=parseOpportunityPlan(await file.text());
        if(!host.isConnected)return;
        // Reimportar o mesmo plano preserva os estados; alterações de identidade não migram.
        const old=new Map(data.plan?.entries.map(x=>[x.id,JSON.stringify(x)])||[]);
        const marks=Object.fromEntries(plan.entries.filter(x=>old.get(x.id)===JSON.stringify(x)&&markFor(data.marks,x.id)).map(x=>[x.id,data.marks[x.id]]));
        const next={plan,marks};localStorage.setItem(key,JSON.stringify(next));data=next;
        draw(host,data,'Plano importado com '+plan.entries.length+(plan.entries.length===1?' oportunidade.':' oportunidades.'));
        host.querySelector('.op-message').classList.add('success');
        host.querySelector('.op-search')?.focus({preventScroll:true});
      }catch(err){
        message(err?.name==='QuotaExceededError'?'Não há espaço para guardar. Mantive o plano anterior.':err?.message||'Não foi possível importar.');
        el.value='';
      }
    }else if(el.matches('[data-op-filter]')){
      filter[el.dataset.opFilter]=el.value;
      if(el.dataset.opFilter==='basis'){
        const month=host.querySelector('[data-op-filter="month"]');
        const available=[...new Set(data.plan.entries.map(x=>x[filter.basis]?.slice(0,7)).filter(Boolean))].sort();
        if(filter.month&&!available.includes(filter.month))filter.month='';
        month.innerHTML=options([['','Todos os meses'],...available.map(x=>[x,niceMonth(x)])],filter.month);
      }
      updateList(host,data);
    }
  });
  host.addEventListener('input',e=>{if(e.target.matches('.op-search')){filter.query=e.target.value;updateList(host,data);}});
  host.addEventListener('click',e=>{
    const target=e.target.closest('[data-op-action]');if(!target)return;
    const action=target.dataset.opAction;
    try{
      if(action==='reset'&&data.plan){
        Object.assign(filter,defaults);
        host.querySelector('.op-fields').innerHTML=picker(data);
        const search=host.querySelector('.op-search');
        search.value='';
        updateList(host,data);
        search.focus({preventScroll:true});
        return;
      }
      if(action==='clear'&&!privateHost){
        host.querySelector('.op-welcome details').innerHTML='<summary>Gerir dados locais</summary><p role="alert">Apagar o plano e todas as marcações deste navegador?</p><div class="op-entry-actions">'+btn('cancel','Cancelar')+btn('confirm-clear','Apagar plano','primary')+'</div>';
        host.querySelector('[data-op-action="cancel"]').focus();
        return;
      }
      if(action==='cancel'&&!privateHost){
        draw(host,data);
        host.querySelector('summary')?.focus();return;
      }
      if(action==='confirm-clear'&&!privateHost){
        localStorage.removeItem(key);data=empty();
        Object.assign(filter,defaults);
        draw(host,data,'Plano removido deste navegador.');host.querySelector('[data-op-file]').focus();return;
      }
      const id=target.closest('[data-op-id]')?.dataset.opId;
      if(!['pending','ordered','received'].includes(action)||!data.plan?.entries.some(x=>x.id===id&&x.status==='planned'))return;
      const marks={...data.marks};
      if(action==='pending')delete marks[id];else marks[id]=action;
      if(usingProtected)localStorage.setItem(privateMarks,JSON.stringify(marks));
      else localStorage.setItem(key,JSON.stringify({plan:data.plan,marks}));
      data={...data,marks};
      updateList(host,data);
      [...host.querySelectorAll('[data-op-id]')].find(x=>x.dataset.opId===id)?.querySelector('button')?.focus({preventScroll:true});
    }catch{message('Não foi possível alterar os dados neste navegador.');}
  });
}
