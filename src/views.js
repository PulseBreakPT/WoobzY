import {button, empty, html, icon, metric, dial} from './ui.js';
export {button, empty, html, icon} from './ui.js';
import {PLAN_ART, PREVIOUS_ART, PLAN_COUNT, PLAN_SECTIONS, PLAN_ZOOM, planResults, planSection, selection} from './faro-plan.js';
import {FARO_DEPARTMENTS, FARO_ZOOM, faroDepartment, faroTasks} from './faro-map.js';
import {
  ZONES, PRIORITIES, STATES, label, calendarDays, totals, tasksFor, matches, nextTask,
  todayAlerts, timeDistance, open, isDone, isActive, isLate, reportSections, dayReport, fold, matchTerms
} from './model.js';

export const nav = {
  inicio:['Visão geral','LayoutGrid'], tarefas:['Tarefas','ListChecks'],
  agenda:['Agenda','CalendarDays'], notas:['Notas','NotebookPen'],
  ronda:['Ronda de loja','ScanLine'], planta:['Planta de Faro','Map'],
  ocorrencias:['Ocorrências','TriangleAlert'], relatorios:['Relatórios','ChartNoAxesColumn'],
  pedidos:['Pedidos de cliente','Contact'], oportunidades:['Oportunidades','Tag'], definicoes:['Definições','Settings']
};
export const types = {
  task:['Tarefa','ListChecks'],
  issue:['Ocorrência','TriangleAlert'], note:['Nota','NotebookPen']
};
export const view = p=>nav[p] || nav.inicio;
const shortDay=new Intl.DateTimeFormat('pt-PT',{day:'numeric',month:'short',timeZone:'Europe/Lisbon'});
export const dateShort = date=>shortDay.format(new Date(date+'T12:00:00Z')).replace(' de ',' ').replace('.','');
function compactDay(date) {
  const weekday=label(date,{weekday:'long'}).split('-')[0];
  const month=label(date,{month:'long'}).slice(0,3).toLowerCase();
  return `${weekday}, ${Number(date.slice(8))} ${month}`;
}
const active = on=>on?' active':'';
const pressed = on=>`aria-pressed="${Boolean(on)}"`;
const glyph = (act,title,ic,style='',id='',val='') =>
  button(act,'',ic,'icon-btn '+style,val,id,`aria-label="${html(title)}" title="${html(title)}"`);
const todayTasks = (state,ui)=>tasksFor(state,ui.clock.date,{carry:true});
const profileIcon = name=>name ? html(name.split(/\s+/).slice(0,2).map(p=>Array.from(p)[0]).join('').toUpperCase()) : icon('UserRound',21);
const cardTitle = (text,right='')=>`<div class="card-title"><h2>${text}</h2>${right}</div>`;

function sideMenu(state,ui) {
  const count = todayTasks(state,ui).filter(open).length;
  function link(key) {
    const [title,ic] = nav[key];
    return `<a class="nav-link${active(ui.page===key)}" href="#${key}" data-act="go" data-value="${key}" title="${title}" aria-label="${title}" ${key===ui.page?'aria-current="page"':''}>${icon(ic,21)}<span>${title}</span>${key==='tarefas'&&count?`<b>${count}</b>`:''}</a>`;
  }
  return `<nav class="links" aria-label="Navegação principal">
      <div class="group"><div class="section-label">O meu dia</div>
      ${['inicio','tarefas','agenda','notas'].map(link).join('')}</div>
      <div class="group"><div class="section-label">Loja</div>
      ${['ronda','planta','pedidos','ocorrencias','oportunidades','relatorios'].map(link).join('')}</div>
      <div class="group utility">
        ${button('help','Ajuda','CircleHelp','nav-link','','','aria-label="Ajuda" title="Ajuda"')}
        ${button('theme',state.theme==='dark'?'Modo claro':'Modo escuro',state.theme==='dark'?'Sun':'Moon','nav-link theme-toggle','','',`aria-label="Modo escuro" title="Alternar tema" ${pressed(state.theme==='dark')}`)}
        ${link('definicoes')}
        ${ui.privateHost?button('private-logout','Sair da sessão','X','nav-link'):''}
      </div>
    </nav>`;
}
// Só os destinos desta lista podem ocupar a quarta posição na barra.
const shortcutsBar = {
  agenda:'Agenda', planta:'Planta', search:'Pesquisa', ronda:'Ronda',
  pedidos:'Pedidos', notas:'Notas', alert:'Alertas', relatorios:'Resumo'
};
export const barKey = key=>Object.hasOwn(shortcutsBar,key)?key:'agenda';
const barTools={search:['Pesquisa global','Search'],alert:['Alertas de hoje','Bell']};
const barItem = key=>barTools[key]||nav[key];
export function barOptions(ui) {
  const selected=barKey(ui.shortcut);
  return `<p class="paragraph">Escolhe o atalho à direita do botão + neste dispositivo.</p>
    <div class="bar-options">${Object.keys(shortcutsBar).map(key=>button('set-shortcut',
      barItem(key)[0],barItem(key)[1],'bar-choice',key,'',
      pressed(selected===key))).join('')}</div>
    ${button('menu','Voltar ao menu','ChevronLeft','text-btn')}`;
}
export function mobile(ui) {
  const slot=barKey(ui.shortcut);
  const items=['inicio','tarefas','add',slot,'menu'];
  return `<nav class="mobile" aria-label="Acessos principais">${items.map(p=>{
    if (p==='add') return glyph('quick','Criar registo','Plus','fab');
    const name=p==='menu'?'Menu':p==='inicio'?'Início':p==='tarefas'?'Tarefas':shortcutsBar[p];
    const act=p==='menu'||barTools[p]?p:'go';
    const current=ui.page===p;
    const selected=current||(p==='menu'&&!items.includes(ui.page));
    return `<button class="mobile-link${active(selected)}" data-act="${act}" data-value="${p}" ${current?'aria-current="page"':''}>
      ${icon(p==='menu'?'Menu':barItem(p)[1],22)}${name}</button>`;
  }).join('')}</nav>`;
}
export function roundBookmark(tasks,ui) {
  const saved=ui.paused;
  if (!saved||saved.date!==ui.clock.date) return;
  return tasks.find(r=>r.id===saved.id&&open(r)&&(!saved.zone||r.zone===saved.zone));
}

function returnToRound(tasks,ui) {
  if (ui.page==='inicio'||(ui.page==='ronda'&&ui.roundMode==='focus')) return '';
  const item=roundBookmark(tasks,ui);
  if (!item) return '';
  return `<aside class="resume" aria-label="Ronda em pausa">
    <button class="resume-link" data-act="resume">
      ${icon('ScanLine',22)}<span><b>Retomar ronda</b> · ${html(item.zone)}</span>${icon('ChevronRight',18)}
    </button>
    ${glyph('forget-step','Fechar atalho da ronda','X')}
  </aside>`;
}
export function shell(state,ui,body,menuOnly=false) {
  if (menuOnly) {
    const key=barKey(ui.shortcut);
    return `<button class="menu-search" data-act="search">${icon('Search')}Pesquisar tarefas, artigos…</button>
      ${sideMenu(state,ui)}
      <button class="bar-edit" data-act="bar-options">
        ${icon(barItem(key)[1],22)}<span>Atalho da barra<strong>${shortcutsBar[key]}</strong></span>
        <b>Alterar</b>${icon('ChevronRight',18)}
      </button>`;
  }
  const unread=todayAlerts(state.records,ui.clock).length;
  return `<div class="workspace${ui.collapsed?' collapsed':''}">
    <aside class="sidebar">
      <a class="brand" href="#inicio" data-act="go" data-value="inicio" aria-label="Bricomarché · Início">
        <img src="assets/marca.webp" alt="Bricomarché" width="640" height="226">
        <img src="assets/icone.svg" class="small-logo" alt="" width="42" height="42">
      </a>
      ${sideMenu(state,ui)}
    </aside>
    <div class="workspace-main">
      <header class="topbar">
        <div class="top-left">
          ${glyph('collapse',ui.collapsed?'Expandir menu':'Recolher menu','PanelLeft','collapse')}
          <span class="divider"></span>
          <div class="location"><a href="#inicio" data-act="go" data-value="inicio">${icon('Store',19)}Loja de Faro</a>${icon('ChevronRight',15)}<strong>${view(ui.page)[0]}</strong></div>
          <a class="mobile-home" href="#inicio" data-act="go" data-value="inicio" aria-label="Bricomarché Faro · Início">
            <img class="mobile-brand" src="assets/marca.webp" width="640" height="226" alt="Bricomarché"><span>Faro</span>
          </a>
        </div>
        <div class="tools">
          <button class="search" data-act="search" aria-label="Pesquisar">${icon('Search',19)}<span>Pesquisar tarefas, artigos…</span><kbd>Ctrl K</kbd></button>
          <button class="icon-btn bell" data-act="alert" aria-label="Alertas de hoje (${unread})">${icon('Bell',22)}${unread?`<i>${unread>99?'99+':unread}</i>`:''}</button>
          <span class="divider"></span>
          <button class="profile" title="Perfil e definições" data-act="go" data-value="definicoes" aria-label="Perfil e definições">
            <span class="avatar">${profileIcon(state.name)}</span><span class="identity"><strong>${html(state.name||'O meu perfil')}</strong><small>Responsável de loja</small></span>${icon('ChevronDown',16)}
          </button>
        </div>
      </header>
      <main id="main" tabindex="-1">
        ${ui.blocked?`<div class="warning" role="alert">Os dados locais estão indisponíveis ou mudaram noutra janela. As novas alterações são temporárias. ${button('download','Exportar cópia','Download','secondary')}${button('reload','Recarregar','','secondary')}</div>`:''}
        ${ui.paused?returnToRound(todayTasks(state,ui),ui):''}
        ${body}
      </main>
    </div>${mobile(ui)}</div>`;
}

function hero(state,ui,tasks,featured) {
  const {date,time}=ui.clock;
  const hour=Number(time.slice(0,2));
  const welcome = hour<6?'Olá':hour<12?'Bom dia':hour<19?'Boa tarde':'Boa noite';
  const name=state.name.trim().split(' ')[0]||'Faro';
  const stats=totals(tasks);
  const saved=roundBookmark(tasks,ui);
  const action=!stats.left?'Ver ronda':stats.done?'Continuar ronda':'Iniciar ronda';
  const start=saved?button('resume','Retomar ronda','ScanLine','primary','','',`aria-label="Retomar ronda · ${html(saved.zone)}"`):
    button(featured?'start-round':'go',action,'ScanLine','primary','ronda',featured?.id);
  const late=tasks.filter(r=>isLate(r,date,time)).length;
  return `<section class="overview" aria-label="Resumo de hoje">
    <div class="hero${Array.from(name).length>6?' long-name':''}">
      <div class="panorama"><img class="storefront" src="assets/faro.webp" alt="" width="1800" height="600" fetchpriority="high"></div>
      <div class="greeting">
        <button class="day-link" data-act="go" data-value="agenda" aria-label="Abrir agenda de hoje, ${label(date)}, ${time}">
          ${icon('CalendarDays',16)}
          <time class="date" datetime="${date}"><span>${label(date)}</span><span>${compactDay(date)}</span></time>
          <time class="local-time">${time}</time>
        </button>
        <h1>${welcome}, <b>${html(name)}</b></h1>
        <div class="hero-buttons">${start + button('new','Nova tarefa','Plus','secondary','task')}</div>
      </div>
      ${button('go','Planta','Map','map-link','planta')}
    </div>
    <div class="counters">
      <button class="completion" data-act="summary" data-value="done" aria-label="Concluídas, ${stats.done} de ${stats.total}, ${stats.percent}%">
        ${dial(stats)}<span class="stat-label">Concluídas</span>
        <strong>${stats.done}<small> / ${stats.total}</small></strong>
      </button>
      ${metric('Tarefas','ListChecks',stats.total,'plain','data-act="summary" data-value="all"')}
      ${metric('Em atraso','Clock3',late,late?'scarlet':'plain','data-act="summary" data-value="late"')}
      ${metric('Prioritárias','Flag',stats.high,'sun','data-act="summary" data-value="high"')}
    </div>
  </section>`;
}

// A hora futura mantém-se acessível mesmo quando há um prazo vencido.
function spotlight(tasks,clock) {
  const next=nextTask(tasks,clock.date,clock.time);
  const late=tasks.filter(r=>isLate(r,clock.date,clock.time))
    .sort((a,b)=>a.priority-b.priority || a.date.localeCompare(b.date) || a.time.localeCompare(b.time))[0];
  const record=late||next||tasks.find(open);
  const heading=late?'Em atraso':next?'A seguir':record?'Por concluir':tasks.length?'Ronda concluída':'Sem tarefas';
  const subtitle=record?.title||'Ver resumo do dia';
  const distance=record?.time?timeDistance(clock.time,record.time):'';
  const when=record?.date!==clock.date?'':distance==='agora'?'Agora':distance?(late?'Há ':'Daqui a ')+distance:'';
  const stamp=record?.date===clock.date?record.time:record?dateShort(record.date):'';
  const markup=`<section class="card next-card${late?' urgent':''}" aria-label="Destaque da ronda">
    <div class="next-line">
      <button class="upcoming" title="${html(subtitle)}"
        ${record?`data-act="open" data-id="${html(record.id)}"`:'data-act="go" data-value="relatorios"'}>
        <span class="next-info">
          <strong class="deadline${stamp?' timed':''}">${icon(late?'Clock3':record?'ScanLine':'CircleCheckBig',17)}${heading}${stamp?`<time>${stamp}</time>`:''}${when?`<small>${when}</small>`:''}</strong>
          <span>${html(subtitle)}</span>
          ${record?`<small>${icon('MapPin',14)}${html(record.zone)}${priority(record)}</small>`:''}
        </span>${icon('ChevronRight',18)}
      </button>
      ${record ? button('toggle','Concluir','Check','finish-next','',record.id,`aria-label="Concluir ${html(record.title)}"`) : ''}
    </div>
    ${late&&next?`<button class="next-time" data-act="open" data-id="${html(next.id)}">
      ${icon('Clock3',16)}<b>A seguir<time>${next.time}</time></b><span>${html(next.title)}</span>${icon('ChevronRight',16)}
    </button>`:''}
  </section>`;
  return {markup,record};
}

function priority(r) {
  return `<span class="badge p${r.priority}"><i></i>${PRIORITIES[r.priority]}</span>`;
}
function metadata(r,clock,withDay=false,timelineDate='',showPriority=false) {
  const parts=[];
  if (r.kind!=='note') parts.push('<i class="pin z'+ZONES.indexOf(r.zone)+'">'+icon('MapPin',14)+'</i>'+html(r.zone));
  const date = withDay||r.date!==(timelineDate||clock.date) ? dateShort(r.date) : '';
  const time=[date,timelineDate?null:r.time].filter(Boolean).join(' · ');
  if (time) parts.push(icon('Clock3',14)+html(time));
  if (r.kind==='issue'&&open(r)&&r.priority===0&&showPriority) parts.push(icon('Flag',14)+'Alta');
  return `<span class="metadata">${parts.map((p,i)=>`<span class="${i>0&&isLate(r,clock.date,clock.time)?'late':''}">${p}</span>`).join('<i></i>')}</span>`;
}
function row(r,clock,projected=false,showDate=false,timelineDate='') {
  const done=isDone(r), task=r.kind==='task';
  const title=html(r.title);
  const mark=task&&!projected ?
    `<button class="checkbox" role="checkbox" aria-checked="${done}" aria-label="${done?'Reabrir':'Concluir'} ${title}" data-act="toggle" data-id="${r.id}"><span>${done?icon('Check',15):''}</span></button>` :
    `<span class="tile small ${task?'neutral':r.kind==='issue'?'red':'amber'}">${icon(types[r.kind][1],18)}</span>`;
  const tag=projected?'div':'button';
  return `<div class="row${done?' finished':''}">${timelineDate?`<span class="time-slot${isLate(r,clock.date,clock.time)?' late':''}">${r.time?`<time datetime="${r.date}T${r.time}">${r.time}</time>`:icon('Clock3',16)}</span>`:''}${mark}
    <${tag} class="row-label" ${projected?'':`data-act="open" data-id="${r.id}"`}>
      <strong>${title}</strong>${metadata(r,clock,showDate,timelineDate,true)}
      ${task&&!done?priority(r):`<span class="badge ${done?'complete':r.kind==='issue'?(r.status===0?'red':'amber'):'state'}">${STATES[r.kind][r.status]}</span>`}
      ${projected?'':icon('ChevronRight',17)}
    </${tag}>
  </div>`;
}
function tabs(list,selected,act) {
  return `<div class="tabs">${list.map(([key,title])=>button(act,title,'','tab'+active(selected===key),key,'',pressed(selected===key))).join('')}</div>`;
}
function segments(label,act,current,items) {
  return `<div class="segments" role="group" aria-label="${label}">${items.map(([value,title,ic])=>
    button(act,title,ic,'segment'+active(value===current),value,'',pressed(value===current))).join('')}</div>`;
}
// Título e número de registos ficam visíveis quando o grupo é recolhido.
function recordGroup(key,mark,title,count,rows) {
  return `<details class="period" data-group="${html(key)}" open>
    <summary>${mark}${html(title)}<span>${count}</span>${icon('ChevronDown',17)}</summary>
    ${rows}
  </details>`;
}
function timeline(list,clock,date) {
  const periods=[
    ['Anteriores','RotateCcw',r=>r.date<date],
    ['Manhã','Sun',r=>r.time && r.time<'12:00'],
    ['Tarde','Sun',r=>r.time && r.time<'19:00'],
    ['Noite','Moon',r=>r.time],
    ['Sem hora','Clock3',()=>true]
  ];
  const groups=periods.map(()=>[]);
  for(const record of list) groups[periods.findIndex(([,,test])=>test(record))].push(record);
  const marker=`<div class="now-line" id="now-line" tabindex="-1"><time>${clock.time}</time>Agora</div>`;
  const isToday=date===clock.date;
  const current=periods.findIndex(([,,test])=>test(clock));
  return `<div class="timeline">${groups.map((records,i)=>{
    const showTime=isToday && i===current;
    if(!records.length&&!showTime) return '';
    const next=showTime ? records.findIndex(r=>r.time>=clock.time) : -1;
    const rows=records.map((r,j)=>(showTime&&j===next?marker:'')+row(r,clock,Boolean(r.routine&&date>clock.date),false,date)).join('');
    return recordGroup(date+'-'+i,icon(periods[i][1],17),periods[i][0],records.length,
      rows+(showTime&&next===-1?marker:''));
  }).join('')}</div>`;
}
function taskRows(list,ui,home) {
  const {clock,sort}=ui;
  if (!list.length) return '';
  if (!home&&sort==='time') return timeline(list,clock,clock.date);
  if (!home&&sort==='zone') {
    const groups=new Map();
    for(const r of list){
      if(!groups.has(r.zone)) groups.set(r.zone,[]);
      groups.get(r.zone).push(r);
    }
    return [...groups].map(([zone,rows])=>recordGroup(clock.date+'-'+zone,
      `<i class="swatch z${ZONES.indexOf(zone)}"></i>`,zone,rows.length,
      rows.map(r=>row(r,clock)).join(''))).join('');
  }
  return list.map(r=>row(r,clock)).join('');
}
function emptyTasks(tab,filters,featured) {
  if(featured)return empty('CircleCheck','Só falta a tarefa em destaque','Marca-a como concluída quando terminares.');
  if(filters)return empty('ListChecks','Sem resultados','Altera os filtros para ver mais tarefas.',button('reset','Limpar filtros','','secondary'));
  if(tab==='done')return empty('CircleCheckBig','Ainda sem tarefas concluídas','As tarefas que marcares aparecem aqui.');
  const title=tab==='high'?'Sem prioridades em aberto':tab==='late'?'Sem tarefas em atraso':'Tudo em dia';
  return empty('ListChecks',title,'Podes acrescentar uma tarefa a qualquer momento.');
}

export function matchingTasks(tasks,ui) {
  const {tab,zone,priority:level,clock}=ui;
  const scope=tasks.filter(r=>(!zone||r.zone===zone) && (level===''||String(r.priority)===level));
  const overdue=scope.filter(r=>isLate(r,clock.date,clock.time));
  const subset=tab==='late'?overdue:scope.filter(r=>tab==='all' ||
    (tab==='done'?isDone(r):open(r)&&(tab!=='high'||r.priority===0)));
  return {subset,overdue};
}
function taskList(tasks,ui,home,featured) {
  const {tab,zone,priority:level,sort}=ui;
  const {subset,overdue}=matchingTasks(tasks,ui);
  if (sort==='time') subset.sort((a,b)=>a.date.localeCompare(b.date)||(a.time||'99').localeCompare(b.time||'99'));
  if (sort==='zone') subset.sort((a,b)=>a.zone.localeCompare(b.zone,'pt'));
  const filters=Boolean(zone||level!==''||(home&&sort!=='priority'));
  const filter=button('filter',filters?'Filtros ativos':'Filtrar','SlidersHorizontal','filter-btn'+active(filters),'','',`aria-label="${filters?'Filtros ativos':'Filtrar tarefas'}"`);
  const late=overdue.length||tab==='late'?
    button('overdue',`${overdue.length} em atraso`,tab==='late'?'X':'Clock3','late-btn'+active(tab==='late'),
      '','',pressed(tab==='late')):'';
  const compact=home&&!filters&&tab==='pending'&&featured&&subset.includes(featured);
  const rest=compact?subset.filter(item=>item!==featured):subset;
  const title=compact&&rest.length?'Outras <b>tarefas</b>':home?'Tarefas <b>de hoje</b>':'Lista <b>do dia</b>';
  const list=home?rest.slice(0,5):rest;
  const tools=home?glyph('new','Nova tarefa','Plus','add-task','','task'):late;
  const heading=cardTitle(title,`<div class="task-tools">${tools}${filter}</div>`);
  const footer=subset.length>list.length||filters ?
    button('full-list',`Ver lista completa (${subset.length})`,'ChevronRight','text-btn forward') :
    button('summary','Ver todas as tarefas','ChevronRight','text-btn forward','all');
  return `<section class="card task-panel">
    ${heading}
    ${tabs([['pending','Pendentes'],['high','Prioritárias'],['done','Concluídas'],['all','Todas']],tab,'tab')}
    ${filters?`<div class="filters">${[zone,PRIORITIES[level],!home?'':sort==='time'?'Por hora':sort==='zone'?'Por zona':''].filter(Boolean).map(html).join(' · ')}${button('reset','Limpar','X','text-btn')}</div>`:''}
    <div class="rows">${taskRows(list,ui,home) || emptyTasks(tab,filters,compact)}</div>
    ${home&&tasks.length&&(!filters||subset.length)?`<div class="card-foot">${button('areas','Ver zonas','Map','text-btn','','','aria-controls="zones"')}${footer}</div>`:''}
  </section>`;
}
function ring(stats) {
  let offset=0;
  const parts=stats.zones.map(({total},i)=>{
    if (!total) return '';
    const n=total*100/stats.total;
    const gap=total===stats.total?0:Math.min(1.1,n/3);
    const el=`<circle class="sector z${i}" data-act="select-zone" data-value="${ZONES[i]}" cx="90" cy="90" r="77" pathLength="100" stroke-dasharray="${n-gap} ${100-n+gap}" stroke-dashoffset="${-offset}"><title>${ZONES[i]} · ${total}</title></circle>`;
    offset+=n;return el;
  });
  return `<div class="ring"><svg viewBox="0 0 180 180" aria-hidden="true">
    ${stats.total?parts.join(''):'<circle class="track" cx="90" cy="90" r="77"/>'}
    </svg><div class="ring-total"><strong>${stats.total}</strong><span>${stats.total===1?'tarefa':'tarefas'}</span></div>
    ${stats.zones.map(({zone,total},i)=>`<div class="ring-focus z${i}" aria-hidden="true"><strong>${total}</strong><span>${zone}</span></div>`).join('')}</div>`;
}
function areaMap(stats,showImage=true,iso=false) {
  const pins=stats.zones.map((item,i)=>{
    const {zone,total,done}=item;
    if (iso && !['Corredor central','Topos'].includes(zone)) return '';
    const desc=zone+' · '+pendingText(item);
    const count=total-done;
    return `<button type="button" class="location-pin z${i}${!count?' clear':''}" data-act="select-zone" data-value="${html(zone)}" data-scope="${count?'pending':'all'}"
      aria-label="${html(desc)}" title="${html(desc)}"><span>${!total?'–':!count?icon('Check',16):count>99?'99+':count}</span></button>`;
  }).join('');
  const list=stats.zones.map((item,i)=>
    `<button class="zone z${i}" data-act="select-zone" data-value="${html(item.zone)}" data-scope="${item.total>item.done?'pending':'all'}">
      ${zoneLine(item,i)}${icon('ChevronRight',15)}</button>`).join('');
  return `<div class="area-map${showImage?'':' zones-list'}">
    ${iso?`<div class="iso-preview">
      <div class="shop">
        <button type="button" data-act="go" data-value="planta" aria-label="Explorar a planta isométrica de Faro">
          <img src="${PLAN_ART}" width="1500" height="800" alt="Vista isométrica da área de venda da loja de Faro.">
        </button>
        ${pins}
      </div>
      ${button('go','Explorar planta','Map','secondary','planta')}
    </div>`:showImage?`<div class="shop">
      <img src="assets/loja.svg" width="720" height="380" alt="Esquema ilustrativo da loja. Os marcadores mostram as tarefas por fazer.">
      ${pins}
    </div>`: ''}
    <div class="legend">${list}</div>
  </div>`;
}
function zoneModes(mode) {
  return `<div class="faro-modes" role="group" aria-label="Vistas das zonas">
    ${[['iso','Planta de Faro'],['faro','Vista 2D'],['map','Ilustração'],['zones-list','Lista']].map(([key,title])=>
      button('chart',title,'','faro-mode'+active(mode===key),key,'',pressed(mode===key))).join('')}
  </div>`;
}
function faroMap(stats,ui) {
  const idx=ui.faroZoom??0, zoom=FARO_ZOOM[idx]??1;
  const selected=faroDepartment(ui.faroArea)??faroDepartment('corredor');
  const task=faroTasks(selected,stats.zones);
  const labelFor=(area,index)=>`${index+1}. ${area.name}`;
  const targetAttrs=area=>`data-act="faro-area" data-value="${area.id}" ${pressed(area.id===selected.id)}`;
  const pending=task?task.total-task.done:0;
  return `<div class="faro-map">
    <div class="faro-map-head">
      <div><h3>Planta de Faro</h3><p class="muted">Vista simplificada, sem escala. Arrasta para explorar ou escolhe uma secção na lista.</p></div>
      <div class="faro-zoom" role="group" aria-label="Controlos de ampliação">
        <button type="button" class="btn" data-act="faro-zoom" data-value="out" aria-label="Afastar" aria-disabled="${idx===0}">−</button>
        <button type="button" class="btn faro-reset" data-act="faro-zoom" data-value="reset" aria-label="Repor vista, ampliação atual ${Math.round(zoom*100)}%">${Math.round(zoom*100)}%</button>
        <button type="button" class="btn" data-act="faro-zoom" data-value="in" aria-label="Aproximar" aria-disabled="${idx===FARO_ZOOM.length-1}">+</button>
      </div>
    </div>
    <div class="faro-scroll" tabindex="0" role="region" aria-label="Planta da loja. Usa as setas para deslocar.">
      <div class="faro-stage" style="--faro-zoom:${zoom}">
        <img src="assets/faro-planta-publica.webp" loading="lazy" decoding="async" width="1400" height="758" alt="Vista geral dos departamentos públicos da loja de Faro.">
        ${FARO_DEPARTMENTS.map((area,i)=>`<button type="button" class="faro-pin" style="--faro-x:${area.x}%;--faro-y:${area.y}%" ${targetAttrs(area)} aria-label="${labelFor(area,i)}" title="${area.name}"><span>${i+1}</span></button>`).join('')}
      </div>
    </div>
    <div class="faro-detail">
      <div aria-live="polite"><strong>${selected.name}</strong><p class="muted">${selected.detail}</p>
        ${task?`<p class="faro-count">${task.total?pending+' por fazer · '+task.done+' concluídas':'Sem tarefas nesta zona'}</p>`:'<p class="muted">Secção de referência, sem contagem própria de tarefas.</p>'}
      </div>
      ${task?button('select-zone',pending?'Ver pendentes':'Ver tarefas','ChevronRight','secondary',task.zone,'',`data-scope="${pending?'pending':'all'}"`):''}
    </div>
    <div class="faro-departments" role="group" aria-label="Secções representadas na planta">
      ${FARO_DEPARTMENTS.map((area,i)=>`<button type="button" class="faro-department" ${targetAttrs(area)}><span>${i+1}</span>${area.name}</button>`).join('')}
    </div>
  </div>`;
}
// Posição das placas nas margens da ilustração. Cada linha aponta para a grelha de Faro.
const signs=[
  ['MD','Madeiras','Wood',299,53],
  ['CZ','Cozinhas','Stove',817,74,'wide'],
  ['PT','Pintura','Roller',1105,196],
  ['AR','Arrumação','Box',1320,329,'wide'],
  ['MC','Construção','Bricks',166,488,'wide'],
  ['F','Ferramentas','Tool',267,680,'','L234 526'],
  ['P','Pet shop','Paw',792,751,'wide'],
  ['JV','Jardim vegetal','Plant',1186,754]
];
const placeAt=([x,y])=>'left:'+x*100+'%;top:'+y*100+'%';

function mapSigns() {
  return signs.map(([id,label,symbol,x,y,size='',bend=''])=>{
    const section=planSection(id);
    const [u,v]=section.position;
    return `<div class="plan-callout ${sectionTone(id)} ${size}">
      <button type="button" class="plan-tag" style="${placeAt([x/1500,y/800])}"
        data-act="plan-select" data-value="${id}" aria-label="Localizar ${section.name}">
        <span>${icon(symbol,16)}${label}</span>
      </button>
      <svg viewBox="0 0 1500 800" aria-hidden="true"><path d="M${x} ${y} ${bend} L${u*1500} ${v*800}"/></svg>
      <i aria-hidden="true" style="${placeAt(section.position)}"></i>
    </div>`;
  }).join('');
}

function planDrawing(plan) {
  const {section,point,position}=selection(plan);
  const zoom=PLAN_ZOOM[plan.zoom]||1;
  const areas=PLAN_SECTIONS.map(s=>`<g class="plan-shape${active(section===s)}" data-act="plan-select" data-value="${s.id}">
    <title>${s.name}</title>${s.blocks.map(([x,y,w,h])=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3"/>`).join('')}
  </g>`).join('');
  const cutouts=section?.blocks.map(([x,y,w,h])=>`M${x} ${y}h${w}v${h}h-${w}Z`).join('');
  const shade=cutouts?`<path class="plan-shade" fill-rule="evenodd" d="M-1000-1000H2000V2000H-1000Z${cutouts}"/>`:'';
  const ends=section?.id==='Topo';
  const topos=ends?section.points.map(item=>{
    const [x,y]=item.position;
    return `<circle cx="${1500*x}" cy="${800*y}" r="8" class="plan-end" data-act="plan-select" data-value="Topo" data-code="${item.code}"><title>${item.code}</title></circle>`;
  }).join(''):'';
  const marker=position && (!ends||point)?`<span class="plan-marker" style="${placeAt(position)}"><b>${point?.code??section.name}</b></span>`:'';
  const tags=section||plan.hideNames?'':mapSigns();
  const shortcuts=plan.expanded&&tags&&!plan.zoom?`<div class="plan-shortcuts" role="group" aria-label="Mais secções">
    ${signs.filter(sign=>sign[5]==='wide').map(([id,label,symbol])=>
      button('plan-select',label,symbol,'secondary '+sectionTone(id),id)).join('')}
  </div>`:'';
  return `<div class="plan-viewport${plan.zoom?' magnified':''}" tabindex="0" role="region" aria-label="Planta isométrica. Usa as setas para deslocar ou escolhe uma secção na lista.">
    <div class="plan-stage" style="--scale:${zoom}">
      <img src="${plan.previous?PREVIOUS_ART:PLAN_ART}" alt="Madeiras e construção à esquerda, corredor central entre os lineares e jardim à direita." width="1500" height="800" draggable="false">
      <svg viewBox="0 0 1500 800" aria-hidden="true">
        <g transform="matrix(1 .46 -1 .46 500 90)">${shade}${areas}</g>${topos}
      </svg>${tags}${marker}
    </div>${shortcuts}
  </div>`;
}

function sectionTone(id) {
  if (['MD','IS','CE','MC','P/J','CO','V','EQ','R'].includes(id)) return 'amber';
  if (['J','JL','JV','M','MJ','SZ'].includes(id)) return 'green';
  if (['P','PS','CZ','D','IL'].includes(id)) return 'neutral';
  if (['CC','Topo','PT'].includes(id)) return 'red';
  return 'neutral';
}

export function planDirectory(plan) {
  const list=planResults(plan.query,plan.section);
  const section=planSection(plan.section);
  const showPoints=section?.points.length>0;
  const title=plan.query.trim()?(list.length===1?'resultado':'resultados'):showPoints?'referências':'secções';
  const rows=list.map(entry=>{
    const {id,code,label,name,points}=entry;
    const group=id||entry.section;
    const tone=sectionTone(group);
    const subtitle=code?planSection(group).name:points.length?points.length+' referências':'Tarefas da ronda';
    const current=code?plan.code===code:plan.section===id;
    return `<button type="button" class="plan-row" data-act="plan-select" data-value="${group}" data-code="${code||''}" ${pressed(current)}>
      <span class="plan-code ${tone}">${id==='Topo'?icon('Tag',18):code||id}</span>
      <span>${label||name}<small>${subtitle}</small></span>${icon('ChevronRight',16)}</button>`;
  }).join('');
  const heading=(!plan.query.trim()&&showPoints)?section.name:list.length+' '+title;
  return `<div class="plan-list-head">
      <h3 aria-live="polite">${heading}</h3>
      ${section||plan.query?button('plan-clear','Ver tudo','RotateCcw','text-btn'):''}
    </div>
    <div class="plan-list">${rows||empty('SearchX','Sem resultados','Experimenta o nome do artigo ou o código do linear.')}</div>`;
}

function planDetail(plan,stats) {
  const {section,point,position}=selection(plan);
  if (!section) return `<div class="plan-info">
    <div class="plan-quick">
      ${button('plan-select','Corredor central','Way','text-btn','CC')}
      ${button('plan-select','Topos','Tag','text-btn','Topo')}
    </div>
    <small>Sem escala</small>
  </div>`;
  const task=faroTasks(section,stats.zones);
  const others=section.points;
  const index=others.indexOf(point);
  const heading=point?point.label:section.name;
  const line=point?section.name:others.length?others.length+' referências':'';
  const lead=point||section.id!=='Topo'
    ?`<button type="button" class="plan-locator" data-act="plan-locate" aria-label="Voltar a centrar ${point?.code??section.name}" title="Voltar a centrar">
      <span><img src="${plan.previous?PREVIOUS_ART:PLAN_ART}" alt="" width="1500" height="800"><i style="${placeAt(position)}"></i></span>
    </button>`:`<span class="plan-code">${icon('Tag')}</span>`;
  return `<div class="plan-info">
    ${lead}
    <div class="plan-caption" role="status"><strong>${point?`<span>${point.code}</span> `:''}${heading}</strong>
      ${line?`<p>${line}</p>`:''}
      ${task?`<p>${task.total-task.done} por fazer · ${task.done} concluídas na zona</p>`:''}</div>
    ${task?button('select-zone',task.total>task.done?'Ver pendentes':'Ver tarefas','ChevronRight','secondary',task.zone,'',`data-scope="${task.total>task.done?'pending':'all'}"`):''}
    ${point?`<div class="plan-step"><span>${index+1} / ${others.length}</span>${[-1,1].map(delta=>{
      const next=others[(index+delta+others.length)%others.length];
      return glyph('plan-step',(delta===1?'Referência seguinte, ':'Referência anterior, ')+next.code,delta===1?'ChevronRight':'ChevronLeft','', '',String(delta));
    }).join('')}</div>`:''}
    ${plan.expanded&&others.length?button('plan-list','Referências','ListChecks','secondary'):''}
  </div>`;
}

function planPage(ui,tasks) {
  const plan=ui.plan??{zoom:0,query:''};
  const stats=totals(tasks);
  const zoom=Math.round(100*PLAN_ZOOM[plan.zoom]);
  const switchArt=button('plan-art',plan.previous?'Ver atual':'Ver anterior','Layers','secondary plan-art','','',
    'aria-label="'+(plan.previous?'Ver planta atual':'Ver planta anterior')+'"');
  const caption=plan.previous?'Desenho anterior':PLAN_SECTIONS.length+' secções · '+PLAN_COUNT+' referências';
  const toggleNames=button('plan-names','Nomes','Eye','text-btn plan-names','','',
    `aria-label="Nomes das secções" title="${plan.hideNames?'Mostrar':'Ocultar'} nomes" ${pressed(!plan.hideNames)}`);
  return `${pageHeading(ui,switchArt,caption)}
    <div class="plan-layout${plan.expanded?' plan-large':''}${plan.query.trim()&&!plan.code?' searching':''}">
      <section class="plan-search card" aria-label="Localizar na planta">
        <label class="plan-field">${icon('Search',19)}
          <input type="search" id="plan-query" aria-label="Pesquisar secção, artigo ou referência" placeholder="Artigo, secção ou código, ex. PT 41" maxlength="80"
            value="${html(plan.query)}" autocomplete="off" enterkeyhint="search" aria-controls="plan-directory">
        </label>
        <div id="plan-directory">${planDirectory(plan)}</div>
      </section>
      <div class="plan-main">
        <section class="card plan-map" aria-label="Mapa interativo">
          <div class="plan-toolbar">
            ${button('plan-reset','Vista geral','ScanLine','text-btn plan-home','','','aria-label="Vista geral" title="Vista geral"')}
            ${plan.section?glyph('plan-locate','Centrar seleção','Locate'):toggleNames}
            <div class="faro-zoom" role="group" aria-label="Ampliação da planta">
              ${button('plan-zoom','−','','','out','','aria-label="Afastar" aria-disabled="'+(plan.zoom===0)+'"')}
              ${button('plan-zoom',zoom+'%','','faro-reset','reset','','aria-label="Repor ampliação"')}
              ${button('plan-zoom','+','','','in','','aria-label="Aproximar" aria-disabled="'+(plan.zoom===PLAN_ZOOM.length-1)+'"')}
            </div>
            ${glyph('plan-expand',plan.expanded?'Fechar ecrã inteiro':'Ecrã inteiro',plan.expanded?'X':'Expand','plan-expand')}
          </div>
          ${planDrawing(plan)}
          ${planDetail(plan,stats)}
        </section>
        <section class="card plan-tasks">${cardTitle('Tarefas <b>por zona</b>',button('go','Ver ronda','ScanLine','text-btn','ronda'))}
          ${areaMap(stats,false)}
        </section>
      </div>
    </div>`;
}

function zoneChart(tasks,ui) {
  const stats=totals(tasks);
  const bars=ui.chart==='bars';
  const map=ui.chart==='map';
  const faro=ui.chart==='faro';
  const list=ui.chart==='zones-list';
  const iso=ui.chart==='iso';
  const area=iso||map||faro||list;
  const modes=`<div class="chart-options" role="group" aria-label="Tipo de gráfico">
      ${[[area?ui.chart:'iso','Map','Esquema da loja'],['ring','ChartPie','Gráfico circular'],['bars','ChartBar','Barras por zona']].map(([key,ic,label])=>
        button('chart','',ic,'icon-btn'+active(key===ui.chart),key,'',`${pressed(key===ui.chart)} aria-label="${label}" title="${label}"`)).join('')}
    </div>`;
  const title=cardTitle(area?'Zonas <b>da loja</b>':'Tarefas <b>por zona</b>',modes);
  const chart=faro?faroMap(stats,ui):map||list||iso?areaMap(stats,map,iso):`<div class="chart${bars?' bars':''}">${bars?'':ring(stats)}
    <div class="legend">${stats.zones.map(({zone,total},i)=>`<button class="zone z${i}" data-act="select-zone" data-value="${html(zone)}">
      <span class="swatch"></span><span>${html(zone)}</span>
      ${bars?`<progress aria-label="${html(zone)}" max="${stats.total||1}" value="${total}"></progress>`:''}
      <b>${total}</b></button>`).join('')}</div>
    </div>`;
  return `<section class="card chart-panel" id="zones" tabindex="-1">${title}${area?zoneModes(ui.chart):''}${chart}</section>`;
}
const zoneIcons=['Way','Sun','Store','Tag','Box'];
function zoneIcon(i) {
  return `<span class="zone-symbol z${i}">${icon(zoneIcons[i],19)}</span>`;
}
function pendingText({total,done}) {
  return !total?'Sem tarefas':done===total?'Concluída':`${total-done} por fazer`;
}
function zoneLine(item,i) {
  const {zone,total,done}=item;
  const complete=done===total&&total>0;
  return `${zoneIcon(i)}<span class="zone-name">${html(zone)}
    <progress aria-label="${html(zone)}" max="${total||1}" value="${done}"></progress></span>
    <span class="area-status${complete?' complete':''}">${complete?icon('CircleCheck',16):''}${pendingText(item)}</span>`;
}
export function zoneSheet(tasks,clock) {
  const stats=totals(tasks);
  return `<div class="zone-sheet">
    ${progressHead(stats,'Ronda <b>de hoje</b>','Progresso da ronda')}
    <div class="zone-index">${stats.zones.map((item,i)=>{
      const {zone,total,done}=item;
      const late=tasks.filter(r=>r.zone===zone&&isLate(r,clock.date,clock.time)).length;
      return `<div class="zone-entry z${i}">
        <button class="zone-open" data-act="select-zone" data-value="${html(zone)}" data-scope="${total>done?'pending':'all'}">
          ${zoneLine(item,i)}
          ${late?`<span class="zone-late">${icon('Clock3',13)}${late} em atraso</span>`:''}
        </button>
        ${total>done?button('guide-zone','Iniciar','','guide-zone',zone,'',`aria-label="Iniciar ronda em ${html(zone)}"`):''}
      </div>`;
    }).join('')}</div>
    <div class="zone-actions">${button('areas','Ver mapa','Map','secondary')+button('go','Ver ronda','ListChecks','primary','ronda')}</div>
  </div>`;
}
function shortcuts() {
  const links=[
    ['zones','','Layers','Zonas','neutral'],
    ['new','note','NotebookPen','Nota','neutral','Nova nota'],
    ['go','pedidos','Contact','Pedidos','neutral'],
    ['new','issue','TriangleAlert','Ocorrência','red','Nova ocorrência'],
    ['go','relatorios','FileText','Resumo','amber','Ver resumo']
  ];
  return `<section class="card shortcuts" aria-label="Ações rápidas"><div class="quick">
    ${links.map(([act,value,ic,title,color,label])=>
      `<button class="shortcut ${color}" data-act="${act}" data-value="${value}"${label?` aria-label="${label}"`:''}><span>${icon(ic,19)}</span>${title}</button>`).join('')}
  </div></section>`;
}
function home(state,ui,tasks) {
  const focus=spotlight(tasks,ui.clock);
  const issues=todayAlerts(state.records,ui.clock).filter(r=>r.kind==='issue');
  const notice=issues.length?`<button class="issue-link" data-act="alert">
    ${icon('TriangleAlert',19)}<strong>${issues.length} ${issues.length===1?'ocorrência aberta':'ocorrências abertas'}</strong>
    <span>${html(issues[0].title)}</span>${icon('ChevronRight',16)}</button>`:'';
  return `${hero(state,ui,tasks,focus.record)}${notice}
    <div class="columns dashboard">
      ${focus.markup}
      ${shortcuts()}
      ${taskList(tasks,ui,true,focus.record)}
      ${zoneChart(tasks,ui)}
    </div>`;
}

function pageHeading(ui,buttonHtml='',note) {
  const [first,...rest]=view(ui.page)[0].split(' ');
  const title=rest.length?`${first} <b>${rest.join(' ')}</b>`:first;
  return `<div class="page-heading"><div class="page-title"><h1>${title}</h1>
    <p>${note||`<time datetime="${ui.clock.date}"><span class="date-long">${label(ui.clock.date)}</span><span class="date-short">${compactDay(ui.clock.date)}</span></time>`}</p></div>${buttonHtml}</div>`;
}
function progressHead(stats,heading,label,action='') {
  return `<div class="progress-head">
    ${dial(stats)}
    <div><h2>${heading}</h2><p>${stats.done} de ${stats.total} ${stats.done===1?'concluída':'concluídas'}</p></div>
    ${action}
    <progress aria-label="${label}" max="${stats.total||1}" value="${stats.done}" class="sr-only"></progress>
  </div>`;
}
function taskPage(ui,tasks) {
  const stats=totals(tasks);
  const sort=segments('Organizar tarefas','sort',ui.sort,[
    ['priority','Prioridade','Flag'],['time','Hora','Clock3'],['zone','Zona','MapPin']
  ]);
  return `${pageHeading(ui,button('new','Nova tarefa','Plus','primary','task'))}
    <div class="task-workspace">
      <div class="task-side">
        <section class="task-progress">
          ${progressHead(stats,'Progresso <b>de hoje</b>','Progresso de hoje',
            button('go','Ver ronda','ChevronRight','step-start forward','ronda'))}
        </section>
        <div class="card panel by-area">
          <h2>Filtrar por zona</h2>
          ${button('task-zone','Todas as zonas','Layers','round-filter'+active(!ui.zone),'','',pressed(!ui.zone))}
          ${stats.zones.map(({zone,total,done},i)=>
            `<button type="button" class="round-filter z${i}${active(ui.zone===zone)}" data-act="task-zone" data-value="${html(zone)}" ${pressed(ui.zone===zone)}>
             ${zoneIcon(i)}${html(zone)}<span class="push" aria-label="${done} de ${total} concluídas">${done}/${total}</span></button>`).join('')}
        </div>
      </div>
      <div class="task-content">${sort}${taskList(tasks,ui,false)}</div>
    </div>`;
}
function focusRound(ui,tasks,stats,remaining) {
  const title=pageHeading(ui,button('round-mode','Ver lista','ListChecks','secondary','list'));
  const pending=tasks.filter(open);
  const index=ui.roundIndex<pending.length?ui.roundIndex:0;
  const item=pending[index], next=pending[index+1]||pending[0];
  const zone=ui.roundZone||'Todas as zonas';
  const actions=remaining?button('next-zone','Próxima zona pendente','ScanLine','primary'):
    button('go','Ver resumo','FileText','primary','relatorios');
  const end=empty('CircleCheckBig',remaining?'Zona concluída':'Ronda concluída',
    remaining?'Podes passar à próxima zona da loja.':'Todas as tarefas estão concluídas.',actions);
  const step=item?`<section class="focus-step" data-step="${html(item.id)}">
      <div class="spread">${metadata(item,ui.clock)}${priority(item)}</div>
      ${isLate(item,ui.clock.date,ui.clock.time)?`<div class="step-late">${icon('Clock3',15)}Em atraso${item.date===ui.clock.date?' · '+timeDistance(ui.clock.time,item.time):''}</div>`:''}
      <h2 tabindex="-1">${html(item.title)}</h2>
      ${item.body?`<p>${html(item.body)}</p>`:''}
      <div class="step-tools">
        ${button('open','Ficha','FileText','text-btn','',item.id,'aria-label="Ver ficha"')}
        ${button('go','Planta','Map','text-btn','planta')}
        ${button('new','Ocorrência','TriangleAlert','text-btn','issue',item.id,'aria-label="Nova ocorrência"')}
      </div>
      <div class="step-actions">
        ${pending.length>1?button('skip-step','Saltar','ChevronRight','secondary forward',String((index+1)%pending.length)):''}
        ${button('toggle','Concluir','Check','primary','',item.id)}
      </div>
    </section>
    ${pending.length>1?`<button class="step-next" data-act="open" data-id="${html(next.id)}">
      ${icon('Clock3',19)}<span><b>A seguir · ${html(next.zone)}</b>${html(next.title)}</span>${icon('ChevronRight',18)}
    </button>`:''}`:end;
  return `${title}<div class="card guided" tabindex="-1">
    ${progressHead(stats,html(zone),'Progresso da zona',
      button('choose-zone','Mudar zona','Layers','step-start'))}${step}
  </div>`;
}

export function zoneButtons(stat,zone) {
  const filter=(name,done,total,i)=>{
    const selected=zone===name;
    return `<button type="button" class="round-filter z${i}${active(selected)}" data-act="round-zone" data-value="${html(name)}" ${pressed(selected)}>
      ${name?zoneIcon(i):icon('Layers',18)}
      <span>${name||'Todas as zonas'}</span><span class="push">${done}/${total}</span>
      <progress aria-label="${name||'Todas as zonas'}" max="${total||1}" value="${done}"></progress></button>`;
  };
  return `<div class="zone-list">${filter('',stat.done,stat.total,'all')}
    ${stat.zones.map(({zone,done,total},i)=>filter(zone,done,total,i)).join('')}</div>`;
}
function round(ui,tasks) {
  const stat=totals(tasks), zone=ui.roundZone||'';
  const filtered=tasks.filter(r=>!zone||r.zone===zone);
  const stats=zone?totals(filtered):stat;
  if(ui.roundMode==='focus')return focusRound(ui,filtered,stats,stat.left);
  const heading=stat.left?'Progresso <b>da ronda</b>':stat.total?'Ronda concluída':'Ronda sem tarefas';
  const start=stats.left?button('round-mode','Uma de cada vez','ScanLine','step-start','focus'):'';
  return `${pageHeading(ui,button('new','Nova tarefa','Plus','primary','task'))}
    <section class="round-summary">
      ${progressHead(stat,heading,'Progresso da ronda',start)}
    </section>
    <div class="columns reverse"><div class="card panel zones-panel">${zoneButtons(stat,zone)}</div>
      <section class="card task-panel">${cardTitle(zone||'Todas as zonas',`<b class="muted">${stats.done}/${stats.total}</b>`)}
        <div class="rows">${filtered.map(r=>row(r,ui.clock)).join('') || empty('CircleCheck','Zona livre','Sem verificações previstas.')}</div>
        <div class="card-foot">${stat.left? button('next-zone','Próxima zona pendente','ScanLine','text-btn'):button('go','Ver resumo','FileText','text-btn','relatorios')}</div>
      </section>
    </div>`;
}

function calendar(state,ui) {
  const {date,clock}=ui;
  const month=ui.calendar==='month';
  const days=calendarDays(date,month);
  const counts=new Map();
  for(const r of state.records) {
    if(isActive(r)) counts.set(r.date,(counts.get(r.date)||0)+1);
  }
  const short=day=>label(day,{weekday:'short'}).slice(0,3);
  const header=month?days.slice(0,7).map(day=>`<span class="day-name">${short(day)}</span>`).join(''):'';
  const cells=days.map(day=>{
    const forecast=day>clock.date&&!state.days.includes(day);
    const scheduled=counts.get(day)||0;
    const count=scheduled+(forecast?state.routines.length:0);
    const outside=month&&day.slice(0,7)!==date.slice(0,7);
    const today=day===clock.date;
    return `<button type="button" class="weekday${active(day===date)}${today?' today':''}${outside?' outside':''}"
        data-act="day" data-value="${day}" aria-label="${label(day)}, ${count} ${count===1?'registo':'registos'}"
        ${pressed(day===date)} ${today?'aria-current="date"':''} ${day<'1900-01-01'||day>'9900-01-01'?'disabled':''}>
      ${month?'':`<span>${short(day)}</span>`}<strong>${Number(day.slice(8))}</strong>
      <span class="day-mark${count?' filled':''}${count&&!scheduled?' forecast':''}"></span></button>`;
  }).join('');
  const mode=segments('Vista da agenda','calendar',month?'month':'week',[['week','Semana'],['month','Mês']]);
  const unit=month?'Mês':'Semana', action=month?'shift-month':'shift';
  return `<section class="card calendar" aria-label="Calendário">
    <div class="date-choose">
      ${glyph(action,unit+' anterior','ChevronLeft','','',month?'-1':'-7')}
      <label class="month-pick">
        <span>${label(date,{month:'long',year:'numeric'})}${icon('ChevronDown',16)}</span>
        <input type="date" id="agenda-date" aria-label="Escolher data" value="${date}" min="1900-01-01" max="9900-01-01">
      </label>
      ${glyph(action,unit+' seguinte','ChevronRight','','',month?'1':'7')}
    </div>
    <div class="week${month?' month':''}">${header}${cells}</div>
    <div class="spread">${mode}${button('today','Hoje','CalendarDays','text-btn')}</div>
  </section>`;
}
function agenda(state,ui) {
  const {date,clock}=ui;
  const items=state.records.filter(r=>isActive(r)&&r.date===date&&r.kind!=='task');
  const list=tasksFor(state,date,{forecast:date>clock.date}).concat(items).sort((a,b)=>(a.time||'99').localeCompare(b.time||'99'));
  const jump=list.length&&date===clock.date?button('now','Agora','Clock3','jump-now'):'';
  const forecast=date>clock.date&&list.some(r=>r.routine);
  return `${pageHeading(ui,button('new','Nova tarefa','Plus','primary','task'),
      `<time datetime="${date}"><span class="date-long">${label(date)}</span><span class="date-short">${compactDay(date)}</span></time>`)}
    <div class="planner">${calendar(state,ui)}
      <section class="card task-panel schedule">
        ${cardTitle(`Plano <b>do dia</b> <span class="day-count">${list.length}</span>`,jump)}
        ${forecast?'<p class="hint">A rotina prevista pode ser ajustada nas tarefas de hoje.</p>':''}
        <div class="rows">${list.length?timeline(list,clock,date):empty('CalendarDays','Dia livre','Não há nada marcado para este dia.')}</div>
      </section>
    </div>`;
}
const templates={
  note:[
    ['Passagem de turno','FileText','neutral',['Por concluir','Acompanhar no próximo turno']],
    ['Lista de material','ListChecks','amber',['Material e quantidade','Secção','Prazo']],
    ['Reunião de equipa','Contact','neutral',['Assuntos','Decisões','Próximos passos']]
  ],
  issue:[
    ['Preço em falta','Flag','red',['Artigo e referência','Local na loja','Ação necessária']],
    ['Material danificado','TriangleAlert','amber',['Artigo','Dano observado','Medidas tomadas']],
    ['Exposição incompleta','Store','neutral',['Exposição','Material em falta','Próximo passo']]
  ]
};
function templateShelf(kind,expanded) {
  return `<details class="card templates" ${expanded?'open':''}>
    <summary>${icon('Layers',19)}${kind==='note'?'Modelos de nota':'Ocorrências frequentes'}${icon('ChevronDown',19)}</summary>
    <div>${templates[kind].map(([title,ic,color,fields],i)=>
      `<button type="button" class="preset ${color}" data-act="preset" data-value="${kind}" data-id="${i}">
        <span class="tile">${icon(ic,19)}</span><span><strong>${title}</strong>
        <small>${fields.join(' · ')}</small></span>${icon('Plus',17)}
      </button>`).join('')}</div>
  </details>`;
}
function collection(state,ui,kind) {
  const notes=kind==='note';
  const all=state.records.filter(r=>r.kind===kind);
  const list=all.filter(r=>notes||ui.list==='all'||isDone(r)===(ui.list==='done'))
    .reverse().sort((a,b)=>notes?b.date.localeCompare(a.date):a.date.localeCompare(b.date)||a.priority-b.priority);
  const create=button('new',notes?'Nova nota':'Nova ocorrência','Plus','primary',kind);
  const heading=pageHeading(ui,create)+templateShelf(kind,!all.length);
  if(notes) {
    if(!list.length)return heading+`<section class="card notebook-empty">${empty('NotebookPen','Sem notas','Escolhe um modelo ou escreve uma nota livre para o próximo turno.')}</section>`;
    return heading+`<section class="notes">${list.map(r=>`<button class="card note" data-act="open" data-id="${r.id}">
      <span class="note-info">${icon('NotebookPen',18)}${r.date===ui.clock.date?'Hoje':label(r.date,{dateStyle:'medium'})}${icon('ArrowUpRight',17)}</span>
      <h2>${html(r.title)}</h2><p>${html(r.body)}</p></button>`).join('')}</section>`;
  }
  const done=all.filter(isDone).length;
  const headingText=ui.list==='done'?'Sem ocorrências resolvidas':ui.list==='open'?'Sem ocorrências em aberto':'Sem ocorrências';
  const hint=ui.list==='done'?'As ocorrências que resolveres aparecem aqui.':'Regista uma situação que precise de acompanhamento.';
  return heading+`<section class="card task-panel collection">
    ${tabs([['open','Em aberto · '+(all.length-done)],['done','Resolvidas · '+done],['all','Todas · '+all.length]],ui.list,'scope')}
    <div class="rows">${list.map(r=>row(r,ui.clock,false,true)).join('')||empty('TriangleAlert',headingText,hint)}</div>
  </section>`;
}
function printReport(date,stats,sections) {
  const groups=sections.filter(([,list])=>list.length).map(([title,list])=>
    `<h3>${title} · ${list.length}</h3>
    <ul>${list.map(r=>`<li><time>${r.date===date?(r.time||'—'):dateShort(r.date)}</time>
      <span>${html(r.title)}</span><b>${html(r.zone)}</b></li>`).join('')}</ul>`).join('');
  return `<article class="print-report">
    <header><img src="assets/marca.webp" width="640" height="226" alt="Bricomarché">
      <div><h2>Passagem de turno</h2>Faro · ${label(date)}</div></header>
    <p>${stats.done} de ${stats.total} tarefas concluídas · ${stats.percent}%</p>
    <div>${stats.zones.filter(z=>z.total).map(z=>`<span>${z.zone} <b>${z.done}/${z.total}</b></span>`).join('')}</div>
    ${groups||'<p>Tudo em dia</p>'}
  </article>`;
}
function reports(state,ui,tasks) {
  const stats=totals(tasks);
  const date=ui.clock.date;
  const sections=reportSections(state,date,tasks);
  const preview=ui.reportView==='text';
  const display=segments('Vista do relatório','report-view',preview?'text':'list',[
    ['list','Lista','ListChecks'],['text','Resumo','FileText']
  ]);
  const list=sections.filter(([,rows])=>rows.length).map(([title,rows])=>
    `<h3>${title}<span>${rows.length}</span></h3>${rows.map(r=>row(r,ui.clock)).join('')}`).join('');
  const [[,issues]]=sections;
  const counts=[
    ['summary','pending','ListChecks','Pendentes',stats.left,'coal'],
    ['summary','high','Flag','Prioritárias',stats.high,'sun'],
    ['go','ocorrencias','TriangleAlert','Ocorrências',issues.length,'scarlet']
  ];
  return `${pageHeading(ui,button('copy','Copiar resumo','Copy','primary'))}
    <div class="columns handover">
      <section class="card report">
        <div class="report-head">
          ${progressHead(stats,'Passagem <b>de turno</b>','Progresso da loja')}
          <div class="handover-totals">${counts.map(([act,value,ic,title,count,tone])=>
            metric(title,ic,count,tone,`data-act="${act}" data-value="${value}"`)).join('')}</div>
        </div>
        <div class="report-body">
          <div class="spread report-tools">${display}
            <div>${glyph('download-report','Guardar texto','FileDown')}${glyph('print-report','Imprimir passagem de turno','Printer')}</div>
          </div>
          ${preview?`<pre class="copy-preview" tabindex="0" aria-label="Texto para copiar">${html(dayReport(state,date,tasks))}</pre>`:
            list||empty('CircleCheckBig','Tudo em dia','Sem tarefas ou ocorrências em aberto.')}
        </div>
      </section>
      <div class="stack">${zoneChart(tasks,ui)}
        <section class="card panel progress-panel"><h2>Progresso <b>por zona</b></h2>
        ${stats.zones.map(({zone,total,done},i)=>`<div class="progress-row z${i}"><div class="spread"><span>${zone}</span><b>${done}/${total}</b></div><progress aria-label="${zone}" max="${total||1}" value="${done}"></progress></div>`).join('')}
        </section>
      </div>
    </div>${printReport(date,stats,sections)}`;
}
function settings(state,ui) {
  return `${pageHeading(ui,button('help','Ajuda','CircleHelp','secondary'),'Preferências deste dispositivo')}
    <div class="columns">
      <div class="stack">
        <form class="card panel" id="profile-form"><h2 class="section-title">${icon('UserRound')}O meu perfil</h2>
          <label>Nome a apresentar<input name="name" autocomplete="given-name" placeholder="O teu nome" value="${html(state.name)}" maxlength="30"></label>
          <p>O teu nome aparece na saudação e no perfil deste navegador.</p>
          <div class="actions"><button class="btn primary" type="submit">${icon('Check')}Guardar perfil</button></div>
        </form>
        <section class="card panel"><h2 class="section-title">${icon('ListChecks')}Rotina diária</h2><p>${state.routines.length} verificações repetem-se a cada dia. Ajusta a hora, a prioridade e a repetição ao editar cada tarefa. As horas iniciais são sugestões e seguem a hora de Faro.</p>
        ${button('go','Gerir tarefas','ListChecks','secondary','tarefas')}</section>
        <section class="card panel"><h2 class="section-title">${icon('Sun')}Aspeto</h2><p>Tema atual · ${state.theme==='dark'?'Escuro':'Claro'}</p>
          ${button('theme',state.theme==='dark'?'Usar modo claro':'Usar modo escuro',state.theme==='dark'?'Sun':'Moon','secondary')}</section>
      </div>
      <section class="card panel"><h2 class="section-title">${icon('Database')}Dados e cópias</h2><p>Os teus registos ficam apenas neste navegador. Não há sincronização entre dispositivos. Se limpares os dados do site, perdes os registos.</p>
        <p>Evita dados pessoais de clientes. Guarda a cópia num local seguro. O ficheiro inclui as notas e não tem palavra-passe.</p>
        <div class="button-stack">${button('download','Exportar cópia','Download','secondary') +button('import','Restaurar cópia','Upload','secondary')}</div>
        <p class="hint">WoobzY · Projeto pessoal independente, sem ligação aos sistemas de loja.</p>
      </section>
    </div>`;
}
export function content(state,ui) {
  const tasks=todayTasks(state,ui);
  switch (ui.page) {
    case 'tarefas': return taskPage(ui,tasks);
    case 'ronda': return round(ui,tasks);
    case 'planta': return planPage(ui,tasks);
    case 'agenda': return agenda(state,ui);
    case 'notas': return collection(state,ui,'note');
    case 'ocorrencias': return collection(state,ui,'issue');
    case 'relatorios': return reports(state,ui,tasks);
    case 'pedidos': return pageHeading(ui,'','Contactos, prazos e próximas ações')+'<div id="requests-mount"></div>';
    case 'oportunidades': return pageHeading(ui,'','Plano anual de encomendas, MEA e entrada de stock')+'<div id="opportunities-mount"></div>';
    case 'definicoes': return settings(state,ui);
    default: return home(state,ui,tasks);
  }
}

export function dialog(title,body) {
  return `<div class="modal-head"><h2 id="modal-heading">${html(title)}</h2>${glyph('close','Fechar','X')}</div>
    <div class="discard" hidden>Sair sem guardar as alterações?<div class="actions">${button('stay','Continuar a editar','','secondary')+button('discard','Sair','','primary')}</div></div>
    <div class="modal-body">${body}</div>`;
}
const options=(list,value)=>list.map(([val,text])=>`<option value="${html(val)}" ${String(value)===String(val)?'selected':''}>${html(text)}</option>`).join('');
const zoneOptions=ZONES.map(zone=>[zone,zone]);
const levels=PRIORITIES.map((text,i)=>[i,text]);
const select=(name,title,entries,value)=>`<label>${title}<span class="select"><select name="${name}">${options(entries,value)}</select>${icon('ChevronDown',16)}</span></label>`;
const baseFilters={zone:'',priority:'',sort:'priority'};
export function filterLabel(tasks,ui) {
  const count=matchingTasks(tasks,ui).subset.length;
  const action=ui.page==='inicio'||!count?'Aplicar ·':'Ver';
  return `${action} ${count} ${count===1?'tarefa':'tarefas'}`;
}
export function filterForm(ui,tasks) {
  const choices=(key,label,options)=>`<fieldset class="choices ${key}-choices"><legend>${label}</legend>
    <div>${options.map(([value,name,mark])=>`<label>
      <input type="radio" name="${key}" value="${html(value)}" ${String(ui[key]??baseFilters[key])===String(value)?'checked':''}>
      <span>${mark||''}${html(name)}</span>
    </label>`).join('')}</div></fieldset>`;
  return `<form id="filters">
    ${choices('zone','Zona',[['','Todas',icon('Layers',18)],...ZONES.map((z,i)=>[z,z,zoneIcon(i)])])}
    ${choices('priority','Prioridade',[['','Todas'],...levels.map(([n,name])=>[n,name,`<i class="p${n}"></i>`])])}
    ${choices('sort','Ordenar por',[['priority','Prioridade',icon('Flag',16)],['time','Hora',icon('Clock3',16)],['zone','Zona',icon('MapPin',16)]])}
    <div class="actions">${button('clear-filters','Limpar','RotateCcw','text-btn')}
      <button class="btn primary" type="submit"><span aria-live="polite">${filterLabel(tasks,ui)}</span>${icon('ChevronRight',17)}</button>
    </div>
  </form>`;
}
export function recordForm({kind,date,item,zone,today,preset}) {
  const task=kind==='task', note=kind==='note';
  const examples={task:'O que precisa de ser feito?',issue:'O que aconteceu?',note:'Título da nota'};
  const day=item?.date||date;
  const template=templates[kind]?.[preset];
  const title=item?.title??template?.[0]??'';
  const body=item?.body??template?.[3]?.map(text=>'• '+text+'\n').join('\n')??'';
  return `<form id="editor" data-kind="${kind}" data-id="${item?.id||''}">
    <label>Título<input type="text" name="title" autocomplete="off" required maxlength="120" placeholder="${examples[kind]}" value="${html(title)}" ${template?'':'autofocus'}></label>
    ${note?'':`<div class="grid-form">
      ${select('zone','Zona',zoneOptions,item?.zone||zone||ZONES[0])}
      ${select('priority','Prioridade',levels,item?.priority??1)}
      <label>Data<input type="date" name="date" min="1900-01-01" max="9900-01-01" value="${day}" required ${item?.routine?'readonly':''}></label>
      <label>Hora<input type="time" name="time" value="${item?.time||''}"></label>
    </div>`}
    ${task&&(!item?.routine||day===today)?`<label class="repeat"><input id="repeat" name="repeat" type="checkbox" ${item?.routine?'checked':''} ${day!==today?'disabled':''}>Repetir todos os dias a partir de hoje</label>`:''}
    ${!note&&!task?select('status','Estado',STATES[kind].map((s,i)=>[i,s]),item?.status??0):''}
    <label>${note?'Nota':'Observações'}<textarea rows="${note||template?7:3}" name="body" maxlength="3000" placeholder="Acrescenta detalhes, se necessário." ${template?'autofocus':''}>${html(body)}</textarea></label>
    ${note?'<p class="hint">Usa referências internas e evita dados pessoais.</p>':''}
    <div class="actions">${button('close','Cancelar')}<button class="btn primary" type="submit">${icon('Check')}Guardar</button></div>
  </form>`;
}
export function detail(r,clock) {
  const task=r.kind==='task',note=r.kind==='note';
  const action=task?(isDone(r)?'Reabrir':'Concluir'):isDone(r)?'Reabrir':STATES[r.kind][r.status+1];
  return `<div class="record-view">
      <h3>${html(r.title)}</h3>${metadata(r,clock,true)}
      ${note?'':`<div class="tags">${priority(r)}<span class="badge state">${STATES[r.kind][r.status]}</span>${r.routine?'<span class="badge state">Diária</span>':''}</div>`}
      ${r.body?`<p class="free-text">${html(r.body)}</p>`:''}
      <div class="actions">
        ${glyph('remove','Eliminar','Trash2','remove',r.id)}
        ${button('edit','Editar','SquarePen',note?'primary':'secondary','',r.id)}
        ${note?'':button(task?'toggle':'advance',action,isDone(r)?'RotateCcw':'Check','primary','',r.id)}
      </div></div>`;
}
function alertRow(item,clock) {
  const late=isLate(item,clock.date,clock.time);
  let caption=item.time||'Sem hora';
  if(item.date!==clock.date)caption=dateShort(item.date);
  else if(late)caption='Há '+timeDistance(item.time,clock.time);
  else if(item.time===clock.time)caption='Agora';
  const label=item.kind==='issue'?STATES.issue[item.status]:item.priority===0?'Alta':'';
  return `<button type="button" class="alert-item" data-act="alert-detail" data-id="${html(item.id)}">
    <strong>${html(item.title)}</strong>
    <span class="alert-meta">
      <span class="pin z${ZONES.indexOf(item.zone)}">${icon('MapPin',14)}</span>${html(item.zone)}
      ${label?`<span class="alert-state">${label}</span>`:''}
    </span>
    <span class="alert-due${late?' late':''}">${icon('Clock3',14)}${caption}</span>
    ${icon('ChevronRight',16)}
  </button>`;
}
export function alertPanel(state,clock) {
  const items=todayAlerts(state.records,clock);
  if(!items.length)return empty('CircleCheckBig','Sem alertas','Está tudo em dia.');
  const groups=[
    ['Ocorrências em aberto','TriangleAlert','amber',[]],
    ['Tarefas em atraso','Clock3','red',[]],
    ['Prioridade alta','Flag','neutral',[]]
  ];
  for(const item of items) {
    const index=item.kind==='issue'?0:isLate(item,clock.date,clock.time)?1:2;
    groups[index][3].push(item);
  }
  return groups.map(([title,ic,color,list])=>list.length?`<details open class="alert-group ${color}">
    <summary>${icon(ic,19)}${title}<span>${list.length}</span>${icon('ChevronDown',17)}</summary>
    ${list.map(item=>alertRow(item,clock)).join('')}
  </details>`:'').join('');
}

// Numa conta com vários meses de registos, só montar o que já se pode consultar.
const resultBatch=30;
export function searchPanel(state,clock) {
  const scope=segments('Pesquisar em','search-scope','all',[
    ['all','Tudo','Search'],['map','Planta','Map'],['records','Registos','ListChecks']
  ]);
  return `<div class="search-field">${icon('Search')}<input type="search" id="query" aria-label="Pesquisar páginas, artigos e registos" placeholder="Artigo, código, tarefa ou página" maxlength="160" enterkeyhint="search" aria-controls="results" autocomplete="off" autofocus>
    ${glyph('clear-query','Limpar pesquisa','X','query-clear')}</div>
    ${scope}<div class="search-status sr-only" role="status"></div>
    <div id="results" class="results">${results(state,'',clock)}</div>`;
}
function locationResult(item,unique) {
  // Os topos da loja são posições distintas. Só uma referência concreta leva marcador.
  const preview=unique&&item.code&&item.position;
  const section=item.code?planSection(item.section).name:'Secção';
  return `<button type="button" class="result${preview?' location-match':''}" data-act="find-location" data-value="${html(item.id||item.section)}" data-code="${html(item.code||'')}">
    <span class="plan-code">${html(item.code||item.id)}</span>
    <span><strong>${html(item.name||item.label)}</strong><small>${html(section)}</small></span>
    ${preview?`<span class="location-preview">
      <img src="${PLAN_ART}" alt="" width="1500" height="800">
      <i class="plan-marker" style="${placeAt(item.position)}"></i></span>
      <span class="open-map">Abrir na planta ${icon('ArrowUpRight',18)}</span>`:icon('Map',18)}
  </button>`;
}
export function results(state,q,clock,custom,limit=resultBatch,scope='all') {
  const term=fold(q);
  const all=scope==='map'?[]:custom?.filter(isActive) || state.records.filter(r=>(!r.routine || r.date===clock.date) && matches(r,q))
    .reverse().sort((a,b)=>Number(isDone(a))-Number(isDone(b)) || Number(b.date===clock.date)-Number(a.date===clock.date)||b.date.localeCompare(a.date));
  const pages=custom||scope!=='all'?[]:Object.entries(nav).filter(([page,[title]])=>term?
    matchTerms(term,[page,title,page==='pedidos'?'contactos clientes telefone':'']):['ronda','planta','pedidos','relatorios'].includes(page));
  const inMap=scope==='map';
  const locations=!custom&&(inMap||(scope==='all'&&term.length>=2&&/[a-z0-9]/.test(term)))?planResults(term):[];
  const mapLimit=inMap?resultBatch:3;
  if(!all.length&&!pages.length&&!locations.length) {
    const hint=inMap?'Pesquisa por artigo, secção ou código do linear.':
      scope==='records'?'Pesquisa por título, zona ou texto do registo.':'Experimenta outra página, tarefa, zona ou referência.';
    return empty('SearchX','Sem resultados',hint);
  }
  const links=pages.length?`<div class="page-results" role="group" aria-label="Páginas">${pages.map(([page,[title,ic]])=>
    button('go',title,ic,'page-result',page)).join('')}</div>`:'';
  const map=locations.length?`<section class="search-group">
    <h3>Na planta <b>${locations.length}</b></h3>
    ${locations.slice(0,mapLimit).map(item=>locationResult(item,locations.length===1)).join('')}
    ${locations.length>mapLimit?button('find-all','Ver na planta ('+locations.length+')','ChevronRight','text-btn forward'):''}
  </section>`:'';
  const records=all.length?`<section class="search-group"><h3>Registos <b>${all.length}</b></h3>
    <div class="result-list">${all.slice(0,limit).map(r=>`<button class="result" data-act="open" data-id="${html(r.id)}">
      <span class="tile small ${r.kind==='issue'?'red':r.kind==='task'?'neutral':'amber'}">${icon(types[r.kind][1],18)}</span><span><strong>${html(r.title)}</strong><small>${[types[r.kind][0],dateShort(r.date),r.time,r.kind==='note'?'':STATES[r.kind][r.status]].filter(Boolean).join(' · ')}</small></span>${icon('ChevronRight',16)}</button>`).join('')}</div>
    ${all.length>limit?button('more-results','Mostrar mais registos','ChevronDown','text-btn',String(limit+resultBatch)):''}
  </section>`:'';
  return links+map+records;
}
