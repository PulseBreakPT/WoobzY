import {mountOpportunities} from './opportunities.js';
import {installSiteDateTime} from './ui-date-time.js';
import {installSiteSelects} from './ui-select.js';
import {PLAN_ZOOM, selection, selectLocation} from './faro-plan.js';
import {FARO_ZOOM, faroDepartment} from './faro-map.js';
import {createRequests} from '../pedidos/painel.js';
import sprite from './icons.js';
import {
  STORE_KEY, ZONES, now, shift, shiftMonth, validDate, createState, startDay,
  tasksFor, totals, isDone, isActive, putRecord, setStatus, dayReport, parseBackup
} from './model.js';
import {button, html} from './ui.js';
import {
  shell, mobile, content, planDirectory, nav, view, types, dialog, detail, recordForm,
  searchPanel, results, filterForm, filterLabel, alertPanel, barKey, barOptions, zoneButtons, zoneSheet, roundBookmark
} from './views.js';

const $ = selector => document.querySelector(selector);
const privateHost=Boolean($('meta[name=woobzy-private]'));
const app = $('#app'), modal = $('#modal'), toastBox = $('#toast');
installSiteSelects();
installSiteDateTime();
$('#icons').innerHTML = sprite;
let clock = now();
let state, saved, blocked = false, conflict = false;
let timer, undo, focusBefore, restore, dirty = false;
const profile = $('meta[name=profile]').content;
let requests;
try {
  saved = localStorage.getItem(STORE_KEY);
  state = saved ? parseBackup(saved) : createState(profile);
} catch {
  blocked = true;
  state = createState(profile);
}
// Preferência do dispositivo, independente dos registos e da cópia de segurança.
const BAR_KEY='woobzy.faro.shortcut';
function readShortcut() {
  try {return barKey(localStorage.getItem(BAR_KEY));}
  catch {return 'agenda';}
}
const ui = {
  shortcut:readShortcut(),
  privateHost, page:'inicio', tab:'pending', zone:'', priority:'', sort:'priority', list:'open',
  calendar:matchMedia('(min-width:860px)').matches?'month':'week',
  plan:{zoom:0,section:'',code:'',query:'',previous:false,hideNames:false,expanded:false},
  date:clock.date, chart:'iso', faroZoom:0, faroArea:'corredor', faroPan:null, faroNext:null, collapsed:false, roundZone:'', roundMode:'list', roundIndex:0, reportView:'list', clock, blocked
};

function persist() {
  if (blocked || conflict) return;
  try {
    if (localStorage.getItem(STORE_KEY)!==saved) {
      conflict = true;
      return;
    }
    const raw = JSON.stringify(state);
    localStorage.setItem(STORE_KEY,raw);
    saved = raw;
  } catch {blocked = true;}
}
if (startDay(state,clock.date)) persist();
function mapCenter(viewport) {
  return [(viewport.scrollLeft+viewport.clientWidth/2)/viewport.scrollWidth,
    (viewport.scrollTop+viewport.clientHeight/2)/viewport.scrollHeight];
}
function centerMap(viewport,target) {
  if (!target) return;
  viewport.scrollLeft=target[0]*viewport.scrollWidth-viewport.clientWidth/2;
  viewport.scrollTop=target[1]*viewport.scrollHeight-viewport.clientHeight/2;
}
// O centro do ponto é fixo. Só a legenda se desloca junto aos limites da planta.
function fitMarker(viewport) {
  const marker=viewport.querySelector('.plan-marker');
  if (!marker) return;
  const label=marker.querySelector('b');
  const inset=label.offsetWidth/2+6;
  const x=marker.offsetLeft;
  const width=marker.offsetParent.clientWidth;
  label.style.setProperty('--shift',Math.max(inset-x,Math.min(0,width-inset-x))+'px');
  label.classList.toggle('below',marker.offsetTop<label.offsetHeight+20);
}
// Mantém o marcador à vista ao rodar o telemóvel ou ao abrir o mapa grande.
let planWidth=0, planHeight=0;
const planResize=new ResizeObserver(([entry])=>{
  const viewport=entry.target;
  if (!viewport.isConnected || (viewport.clientWidth===planWidth && viewport.clientHeight===planHeight)) return;
  planWidth=viewport.clientWidth;
  planHeight=viewport.clientHeight;
  fitMarker(viewport);
  if (ui.plan.zoom) centerMap(viewport,selection(ui.plan).position);
});
function render() {
  ui.clock = clock;
  ui.blocked = blocked || conflict;
  document.documentElement.dataset.theme = state.theme;
  document.title = view(ui.page)[0] + ' · WoobzY Faro';
  $('meta[name=theme-color]').content = state.theme === 'dark' ? '#232122' : '#ffffff';
  if (ui.page==='pedidos') requests ??= createRequests($('#requests-template'),toast);
  else requests?.leave();
  requests?.element.remove();
  const currentPlan=$('.plan-viewport');
  const listTop=$('.plan-list')?.scrollTop;
  if (currentPlan) {
    ui.plan.pan=mapCenter(currentPlan);
    planResize.unobserve(currentPlan);
  }
  const currentMap=$('.faro-scroll');
  if (currentMap) ui.faroPan=mapCenter(currentMap);
  const folded=new Set([...app.querySelectorAll('.period:not([open])')].map(el=>el.dataset.group));
  app.innerHTML = shell(state,ui,content(state,ui));
  if (folded.size) {
    for (const group of app.querySelectorAll('.period')) {
      if (folded.has(group.dataset.group)) group.open=false;
    }
  }
  // Guardar só o passo da ronda nesta janela. A posição na lista muda ao concluir tarefas.
  if (ui.page==='ronda'&&ui.roundMode==='focus') {
    const id=$('.focus-step')?.dataset.step;
    ui.paused=id?{id,zone:ui.roundZone,date:clock.date}:null;
  }
  const nextPlan=$('.plan-viewport');
  if (nextPlan) {
    fitMarker(nextPlan);
    centerMap(nextPlan,ui.plan.next??ui.plan.pan);
    planWidth=nextPlan.clientWidth;
    planHeight=nextPlan.clientHeight;
    planResize.observe(nextPlan);
    if (listTop) $('.plan-list').scrollTop=listTop;
    ui.plan.next=null;
  }
  const nextMap=$('.faro-scroll');
  if (nextMap) {
    centerMap(nextMap,ui.faroNext??ui.faroPan);
    ui.faroNext=null;
  }
  if(ui.page==='pedidos') $('#requests-mount').append(requests.element);
  if(ui.page==='oportunidades') mountOpportunities($('#opportunities-mount'),privateHost);
}
function toast(text, before, action='Desfazer') {
  clearTimeout(timer);
  undo = before;
  toastBox.innerHTML = '<span>'+html(text)+'</span>' + (before ? button('undo',action,'','undo') : '');
  toastBox.classList.add('visible');
  timer = setTimeout(clearToast, before ? 6500 : 3600);
}
function clearToast() {
  toastBox.classList.remove('visible');
  toastBox.innerHTML='';
  undo=null;
}
function dismiss() {
  dirty = false;
  modal.close();
  modal.innerHTML = '';
  modal.className = '';
  if (focusBefore?.isConnected) focusBefore.focus({preventScroll:true});
}
function pop(title,body,style='') {
  if (!modal.open) focusBefore = document.activeElement;
  dirty = false;
  modal.className=style;
  modal.innerHTML = dialog(title,body);
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
  const target = modal.querySelector('[autofocus], [data-start]');
  if (target) target.focus({preventScroll:true});
}
function close() {
  if (dirty) {
    const panel = modal.querySelector('.discard');
    panel.hidden = false;
    panel.querySelector('button').focus();
    return;
  }
  dismiss();
}
function update(message,edit,canUndo=false) {
  const origin=modal.open ? focusBefore : document.activeElement;
  const fromList=origin?.closest('.row');
  const visibleRows=()=>[...app.querySelectorAll('.row')].filter(el=>!el.closest('details:not([open])'));
  const position=fromList ? visibleRows().indexOf(fromList) : -1;
  const prior = canUndo ? structuredClone(state) : null;
  edit();
  persist();
  if (modal.open) dismiss();
  render();
  // Ao concluir, a tarefa pode sair da lista ou passar para o fim da ronda.
  if (position>=0) {
    const rows=visibleRows();
    const row=rows[Math.min(position,rows.length-1)];
    const target=row?.querySelector(origin.classList.contains('checkbox')?'.checkbox':'.row-label');
    (target||row?.querySelector('button')||$('#main')).focus({preventScroll:true});
  } else if ($('.guided')) {
    focusStep();
  } else if (origin?.classList.contains('finish-next')) {
    $('.upcoming')?.focus({preventScroll:true});
  } else if (origin?.dataset.act==='theme') {
    const toggles=app.querySelectorAll('[data-act="theme"]');
    const toggle=[...toggles].find(el=>el.offsetWidth && el.className===origin.className);
    (toggle||$('.mobile-link[data-act="menu"]')).focus({preventScroll:true});
  }
  toast(blocked || conflict ? 'Alteração só nesta janela. Exporta uma cópia.' : message,prior);
}
function resetFilter(tab='pending',zone='') {
  Object.assign(ui,{tab,zone,priority:'',sort:'priority'});
}
function route({keep=false}={}) {
  const page = location.hash.slice(1);
  if (page!==ui.page && !undo) clearToast();
  ui.page = Object.hasOwn(nav,page) ? page : 'inicio';
  ui.plan.expanded=false;
  if (page && page!==ui.page) history.replaceState(null,'','#inicio');
  if (!keep) {
    resetFilter();
    ui.date=clock.date;
    ui.list='open';
    ui.reportView='list';
    ui.roundZone='';
    ui.roundMode='list';
    ui.roundIndex=0;
  }
  if (modal.open) dismiss();
  render();
  window.scrollTo(0,0);
}
function go(page,keep=false) {
  if (location.hash!=='#'+page) history.pushState(null,'','#'+page);
  route({keep});
  $('#main').focus({preventScroll:true});
}
window.addEventListener('popstate',()=>route());
window.addEventListener('hashchange',()=>route());
window.addEventListener('storage',e=>{
  if (e.key!==STORE_KEY && e.key!==null) return;
  if (dirty || blocked || conflict || !e.newValue) {
    conflict=true; render(); return;
  }
  try {
    const raw=localStorage.getItem(STORE_KEY);
    state=parseBackup(raw);
    saved=raw;
    if (modal.open) dismiss();
    clearToast();
    render();
  } catch {conflict=true;render();}
});
function tick() {
  const latest = now();
  if (latest.date===clock.date && latest.time===clock.time) return;
  const rollover = latest.date!==clock.date;
  if (rollover && ui.date===clock.date) ui.date=latest.date;
  clock = latest;
  ui.clock=clock;
  if (rollover) {
    startDay(state,clock.date);
    ui.paused=null;
    persist();
    clearToast();
    ui.roundIndex=0;
    if (ui.page==='pedidos') requests?.refreshDay();
  }
  if (modal.open && $('#filters')) updateFilterCount($('#filters'));
  if (modal.open && $('.zone-sheet')) {
    const {act,value}=document.activeElement?.dataset||{};
    $('.zone-sheet').outerHTML=zoneSheet(dayTasks(),clock);
    if (act) [...modal.querySelectorAll('button')].find(btn=>btn.dataset.act===act&&btn.dataset.value===value)?.focus({preventScroll:true});
  }
  if (!modal.open && !$('#edit[open]') && !$('[aria-expanded=true].ui-select-trigger') && !document.activeElement?.matches('input,textarea,select') && (rollover || ['inicio','tarefas','agenda','ronda','planta'].includes(ui.page))) {
    const focus = document.activeElement;
    const group=focus?.closest('.period')?.dataset.group;
    const isHeading=focus?.matches('.period summary');
    // O destaque ou a agenda podem ganhar botões a cada minuto. Usar a identidade
    // da ação evita colocar o foco noutra tarefa quando a ordem muda.
    const same=el=>el.tagName===focus.tagName && el.className===focus.className &&
      ['act','id','value','code'].every(key=>el.dataset[key]===focus.dataset[key]);
    const templates=$('.templates')?.open;
    render();
    if (templates!==undefined && $('.templates')) $('.templates').open=templates;
    let target;
    if (isHeading) target=[...app.querySelectorAll('.period')].find(el=>el.dataset.group===group)?.querySelector('summary');
    else if (focus?.matches('.plan-viewport,button,a,summary')) {
      target=[...app.querySelectorAll('.plan-viewport,button,a,summary')].find(same);
    }
    target?.focus({preventScroll:true});
  }
}
setInterval(tick,15000);
document.addEventListener('visibilitychange',()=>{ if (!document.hidden) tick(); });
function form(kind, item, zone, preset) {
  if (!Object.hasOwn(types,kind)) return;
  const title = types[kind][0].toLowerCase();
  const date = ui.page==='agenda' ? ui.date : clock.date;
  pop((item?'Editar ':'Nova ')+title,recordForm({kind,date,item,zone,today:clock.date,preset}), 'editor');
  if (preset!==undefined) {
    const field=modal.querySelector('textarea');
    const start=field.value.indexOf('\n')+1;
    field.setSelectionRange(start,start);
  }
}
function findRecord(id) { return state.records.find(r=>isActive(r) && r.id===id); }
function showAlerts(backTo='') {
  pop('Alertas de hoje',alertPanel(state,clock),'alerts-dialog');
  if (backTo) {
    const previous=[...modal.querySelectorAll('.alert-item')].find(el=>el.dataset.id===backTo);
    previous?.focus();
  }
}
function showRecord(item) {
  if (!item) return;
  pop(types[item.kind][0],detail(item,clock));
}
function search() {
  pop('Pesquisar',searchPanel(state,clock),'search-dialog');
}
function refreshSearch(term,limit) {
  const panel=$('#results');
  const scope=modal.querySelector('[data-act="search-scope"][aria-pressed=true]').dataset.value;
  panel.innerHTML=results(state,term,clock,null,limit,scope);
  if (!limit) panel.scrollTop=0;
  const count=panel.querySelectorAll('button:not([data-act="find-all"],[data-act="more-results"])').length;
  $('.search-status').textContent=count===1?'1 resultado visível':count+' resultados visíveis';
}
function saveFile(filename,data,type) {
  const url=URL.createObjectURL(new Blob([data],{type}));
  const link=document.createElement('a');
  link.href=url; link.download=filename; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function summary() {
  return dayReport(state,clock.date,tasksFor(state,clock.date,{carry:true}));
}
function copyReport() {
  navigator.clipboard?.writeText(summary()).then(()=>toast('Resumo copiado.')).catch(manualCopy)
    ?? manualCopy();
}
function manualCopy() {
  pop('Copiar resumo','<textarea class="summary" aria-label="Resumo do dia" readonly>'+html(summary())+'</textarea>');
  modal.querySelector('textarea').select();
}
function scrollToPanel(panel,block='center') {
  panel?.focus({preventScroll:true});
  panel?.scrollIntoView({block,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
}
function focusStep() {
  const target=$('.focus-step h2')||$('.guided');
  target?.focus({preventScroll:true});
  if (target && target.getBoundingClientRect().top<0) window.scrollTo(0,0);
}
const dayTasks=()=>tasksFor(state,clock.date,{carry:true});
function updateFilterCount(form) {
  const values=Object.fromEntries(new FormData(form));
  form.querySelector('[aria-live]').textContent=filterLabel(dayTasks(),{...ui,...values});
}
function beginRound(zone='',id='') {
  const pending=dayTasks().filter(r=>!isDone(r)&&(!zone||r.zone===zone));
  resetFilter();
  ui.roundZone=zone;
  ui.roundMode=pending.length?'focus':'list';
  ui.roundIndex=Math.max(0,pending.findIndex(r=>r.id===id));
  ui.paused=null;
  go('ronda',true);
  focusStep();
}
function handle(btn) {
  const {act,id,value} = btn.dataset;
  const record=findRecord(id);
  switch (act) {
    case 'go': return go(value);
    case 'private-logout': {
      if(!privateHost)return;
      const form=document.createElement('form');
      form.action='/sair';form.method='post';document.body.append(form);form.submit();
      return;
    }
    case 'new': return form(value, null, record?.zone||(ui.page==='ronda'?ui.roundZone:ui.zone));
    case 'preset': return form(value,null,'',Number(id));
    case 'open': return showRecord(record);
    case 'edit': return form(record.kind,record);
    case 'close': return close();
    case 'discard': return dismiss();
    case 'stay': modal.querySelector('.discard').hidden=true; return;
    case 'undo': {
      if (!undo) return;
      const previous = undo;
      return update('Alteração desfeita.',()=>{state=previous;});
    }
    case 'toggle': {
      if (!record) return;
      const done = isDone(record);
      return update(done?'Tarefa reaberta.':'Tarefa concluída.',()=>{
        setStatus(record,done ? 0 : 1,clock.date);
      },true);
    }
    case 'advance':
      return update('Estado atualizado.',()=>{
        setStatus(record,isDone(record)?0:record.status+1,clock.date);
      },true);
    case 'remove':
      return pop('Eliminar registo?',`<p class="paragraph">${html(record.title)}</p>
        <div class="actions">${button('close','Cancelar','','secondary')}${button('delete','Eliminar','Trash2','primary','',id)}
        ${record.routine && state.routines.some(r=>r.id===record.routine) ? button('delete-all','Eliminar e parar a repetição','','danger-link','',id):''}</div>`);
    case 'delete':
    case 'delete-all':
      return update('Registo eliminado.',()=>{
        state.records=state.records.filter(r=>r.id!==id);
        if (act==='delete-all') state.routines=state.routines.filter(r=>r.id!==record.routine);
      },true);
    case 'menu': return pop('Menu',shell(state,ui,'',true),'drawer');
    case 'bar-options': return pop('Atalho da barra',barOptions(ui));
    case 'set-shortcut': {
      ui.shortcut=barKey(value);
      let message='Atalho atualizado.';
      try {localStorage.setItem(BAR_KEY,ui.shortcut);}
      catch {message='Atalho alterado apenas nesta janela.';}
      dismiss();
      $('.mobile').outerHTML=mobile(ui);
      $('.mobile-link[data-value="'+ui.shortcut+'"]')?.focus({preventScroll:true});
      toast(message);
      return;
    }
    case 'collapse': ui.collapsed=!ui.collapsed; break;
    case 'theme': return update(state.theme==='light'?'Modo escuro ativo.':'Modo claro ativo.',()=>{
      state.theme = state.theme==='light' ? 'dark' : 'light';
    });
    case 'search': return search();
    case 'clear-query': {
      const field=$('#query');
      field.value='';
      refreshSearch('');
      field.focus();
      return;
    }
    case 'search-scope': {
      for (const option of modal.querySelectorAll('[data-act="search-scope"]')) {
        option.classList.toggle('active',option===btn);
        option.setAttribute('aria-pressed',String(option===btn));
      }
      const input=$('#query');
      input.placeholder={all:'Artigo, código, tarefa ou página',map:'Artigo, secção ou código',records:'Título, zona ou texto do registo'}[value];
      refreshSearch(input.value);
      return;
    }
    case 'more-results': {
      const shown=modal.querySelectorAll('.result-list .result').length;
      refreshSearch($('#query').value,Number(value));
      modal.querySelectorAll('.result-list .result')[shown]?.focus();
      return;
    }
    case 'find-location':
    case 'find-all': {
      const plan=ui.plan;
      const query=$('#query').value.trim();
      Object.assign(plan,{query,code:'',section:'',next:[.5,.5],zoom:0});
      if (act==='find-location'&&!selectLocation(plan,value,btn.dataset.code)) return;
      go('planta');
      const target=act==='find-all'?$('.plan-row'):$('.plan-viewport');
      target?.focus({preventScroll:true});
      if (act==='find-all') target?.scrollIntoView({block:'nearest'});
      return;
    }
    case 'alert': return showAlerts();
    case 'alerts-back': return showAlerts(id);
    case 'alert-detail': {
      if(!record)return showAlerts();
      const back=button('alerts-back','Voltar aos alertas','ChevronLeft','text-btn back-alerts','',id);
      return pop(types[record.kind][0],back+detail(record,clock));
    }
    case 'quick': {
      const colors={task:'neutral',note:'amber',issue:'red'};
      const items=Object.entries(types).map(([key,[title,ic]])=>button('new',title,ic,'quick-btn '+colors[key],key));
      items.push(button('customer-request','Pedido de cliente','Contact','quick-btn neutral'));
      return pop('Criar registo','<div class="quick menu-quick">'+items.join('')+'</div>');
    }
    case 'customer-request':
      if (!requests?.isOpen()) return go('pedidos');
      dismiss();
      return requests.showNew();
    case 'overdue': ui.tab=ui.tab==='late'?'pending':'late'; break;
    case 'tab': ui.tab=value; break;
    case 'sort': ui.sort=value; break;
    case 'task-zone': ui.zone=ui.zone===value?'':value; break;
    case 'scope': ui.list=value; break;
    case 'reset': {
      const sort=ui.sort;
      resetFilter();
      if (ui.page==='tarefas') ui.sort=sort;
      break;
    }
    case 'select-zone':
      resetFilter(btn.dataset.scope||'all',value); go('tarefas',true); return;
    case 'filter': {
      const group={late:'Em atraso',high:'Prioritárias',pending:'Pendentes',done:'Concluídas',all:'Todas'};
      return pop('Filtrar · '+group[ui.tab],filterForm(ui,dayTasks()),'task-filters');
    }
    case 'clear-filters': {
      const form=$('#filters');
      for (const field of form.querySelectorAll('fieldset')) field.querySelector('input').checked=true;
      updateFilterCount(form);
      form.querySelector('input').focus();
      return;
    }
    case 'summary': resetFilter(value); go('tarefas',true); return;
    case 'full-list': return go('tarefas',true);
    case 'zones': return pop('Zonas da loja',zoneSheet(dayTasks(),clock));
    case 'areas':
      if (modal.open) dismiss();
      if (!['iso','map','faro'].includes(ui.chart)) {ui.chart='iso';render();}
      return scrollToPanel($('#zones'),'start');
    case 'chart': ui.chart=value; break;
    case 'plan-art': ui.plan.previous=!ui.plan.previous; break;
    case 'plan-names': ui.plan.hideNames=!ui.plan.hideNames; break;
    case 'plan-expand':
    case 'plan-list': {
      const plan=ui.plan;
      plan.expanded=act==='plan-expand'&&!plan.expanded;
      plan.next=selection(plan).position;
      if (act==='plan-list') plan.query='';
      render();
      const target=act==='plan-list'?$('.plan-row[aria-pressed=true]')||$('.plan-row'):$('.plan-expand');
      target?.focus({preventScroll:true});
      if (act==='plan-list') {
        $('#plan-directory').scrollIntoView({block:'start'});
        target?.scrollIntoView({block:'nearest'});
      } else if (!plan.expanded) $('.plan-map').scrollIntoView({block:'nearest'});
      return;
    }
    case 'plan-locate': {
      const {section,point}=selection(ui.plan);
      if (!section) return;
      const plan=ui.plan;
      if (plan.zoom && (point||section.id!=='Topo')) centerMap($('.plan-viewport'),point?.position??section.position);
      else if (selectLocation(plan,section.id,point?.code)) render();
      $('.plan-viewport').focus({preventScroll:true});
      return;
    }
    case 'plan-reset':
    case 'plan-clear':
      Object.assign(ui.plan,{zoom:0,section:'',code:'',query:'',next:[.5,.5]});
      render();
      $('.plan-list').scrollTop=0;
      $(act==='plan-clear'?'#plan-query':'.plan-viewport').focus({preventScroll:true});
      return;
    case 'plan-zoom': {
      if (btn.getAttribute('aria-disabled')==='true') return;
      const plan=ui.plan;
      plan.zoom=value==='reset'?0:Math.min(PLAN_ZOOM.length-1,Math.max(0,plan.zoom+(value==='in'?1:-1)));
      if (!plan.zoom) plan.next=[.5,.5];
      else if (selection(plan).position) plan.next=selection(plan).position;
      break;
    }
    case 'plan-select':
    case 'plan-step': {
      const plan=ui.plan;
      if (act==='plan-step') {
        const {point,section}=selection(plan);
        if (!point) return;
        const items=section.points;
        const next=items[(items.indexOf(point)+Number(value)+items.length)%items.length];
        plan.query='';
        selectLocation(plan,next.section,next.code);
      } else if (!selectLocation(plan,value,btn.dataset.code)) return;
      render();
      if (!plan.code) $('.plan-list').scrollTop=0;
      const row=$('.plan-row[aria-pressed=true]');
      if (row) {
        const list=$('.plan-list');
        const delta=row.getBoundingClientRect().top-list.getBoundingClientRect().top;
        if (delta<0 || delta+row.offsetHeight>list.clientHeight) list.scrollTop+=delta-list.clientHeight/2;
      }
      const focus=act==='plan-step'?$('.plan-step [data-value="'+value+'"]'):$('.plan-viewport');
      focus?.focus({preventScroll:true});
      $('.plan-map').scrollIntoView({block:'nearest'});
      return;
    }
    case 'faro-zoom':
      if (btn.getAttribute('aria-disabled')==='true') return;
      ui.faroZoom=value==='reset'?0:Math.min(FARO_ZOOM.length-1,Math.max(0,ui.faroZoom+(value==='in'?1:-1)));
      if (value==='reset') ui.faroNext=[0,0];
      break;
    case 'faro-area': {
      const area=faroDepartment(value);
      if (!area) return;
      ui.faroArea=value;
      if (btn.classList.contains('faro-department')) ui.faroNext=[area.x/100,area.y/100];
      render();
      [...app.querySelectorAll('.'+(btn.classList.contains('faro-pin')?'faro-pin':'faro-department'))]
        .find(el=>el.dataset.value===value)?.focus({preventScroll:true});
      return;
    }
    case 'start-round': return beginRound('',id);
    case 'guide-zone': return beginRound(value);
    case 'resume': {
      const item=roundBookmark(dayTasks(),ui);
      if (item) return beginRound(ui.paused.zone,item.id);
      ui.paused=null;
      render();
      return;
    }
    case 'forget-step':
      ui.paused=null;
      $('.resume')?.remove();
      $('#main').focus({preventScroll:true});
      return;
    case 'choose-zone': {
      const stats=totals(tasksFor(state,clock.date,{carry:true}));
      pop('Escolher zona',zoneButtons(stats,ui.roundZone));
      modal.querySelector('.round-filter.active')?.focus({preventScroll:true});
      return;
    }
    case 'round-mode':
      ui.paused=null;
      ui.roundMode=value;
      ui.roundIndex=0;
      render();
      window.scrollTo(0,0);
      if (value==='focus') focusStep();
      else ($('[data-act=round-mode]')||$('#main')).focus({preventScroll:true});
      return;
    case 'skip-step':
      ui.roundIndex=Number(value);
      render();
      focusStep();
      return;
    case 'round-zone':
      if (ui.roundZone!==value) ui.roundIndex=0;
      ui.roundZone=value;
      if (ui.roundMode==='focus') {
        dismiss();
        render();
        focusStep();
        return;
      }
      break;
    case 'next-zone': {
      ui.roundIndex=0;
      const groups=totals(tasksFor(state,clock.date,{carry:true})).zones;
      const start=groups.findIndex(z=>z.zone===ui.roundZone);
      ui.roundZone=[...groups.slice(start+1),...groups.slice(0,start+1)].find(z=>z.done<z.total)?.zone||'';
      render();
      window.scrollTo(0,0);
      if (ui.roundMode==='focus') focusStep();
      else $('.round-filter.active')?.focus({preventScroll:true});
      return;
    }
    case 'now': {
      const current=$('#now-line');
      if (current) current.closest('details').open=true;
      return scrollToPanel(current);
    }
    case 'calendar': ui.calendar=value; break;
    case 'day': ui.date=value; break;
    case 'shift-month':
    case 'shift': {
      const target=(act==='shift'?shift:shiftMonth)(ui.date,Number(value));
      if (target>='1900-01-01' && target<='9900-01-01') ui.date=target;
      break;
    }
    case 'today': ui.date=clock.date; break;
    case 'download': saveFile('woobzy-'+clock.date+'.json',JSON.stringify(state,null,2),'application/json');return;
    case 'report-view': ui.reportView=value; break;
    case 'print-report': window.print(); return;
    case 'download-report': saveFile('ronda-'+clock.date+'.txt',summary(),'text/plain;charset=utf-8');return;
    case 'copy': return copyReport();
    case 'import': $('#import').click();return;
    case 'confirm-import': return update('Cópia restaurada.',()=>{ui.paused=null;state=restore;startDay(state,clock.date);},true);
    case 'reload': return location.reload();
    case 'help': return pop('Como usar o painel',`<div class="help">
      <h3>Organiza o dia</h3><p>As 14 tarefas iniciais são sugestões. Toca numa tarefa e escolhe Editar para ajustar a zona, a hora ou a repetição. As horas seguem o fuso de Faro.</p>
      <h3>Localiza um artigo</h3><p>Abre a lupa e escreve uma família ou uma referência, por exemplo PT 41. Toca no resultado para abrir a planta nesse linear. A pesquisa geral não lê os contactos do cofre.</p>
      <h3>Escolhe o teu atalho</h3><p>No telemóvel, abre Menu e toca em Alterar para escolher a ação à direita do botão +.</p>
      <h3>Faz a ronda</h3><p>Em Zonas, toca em Iniciar junto à área que vais verificar. Podes abrir a planta e usar Retomar ronda para voltar à mesma tarefa enquanto mantiveres esta página aberta. Ao criar uma ocorrência, a zona já está preenchida. As mesmas tarefas aparecem na visão geral. À meia-noite a rotina é renovada e os pendentes sem repetição continuam visíveis.</p>
      <h3>Fecha o turno</h3><p>Em Relatórios, podes copiar o resumo para a equipa. Revê o texto antes de o enviares. Consulta os dias anteriores na Agenda.</p>
      <h3>Protege os registos</h3><p>Os dados ficam neste navegador. Usa referências internas em vez de dados de clientes e guarda cópias nas Definições.</p>
      </div>`);
    default: return;
  }
  render();
  [...app.querySelectorAll('[data-act]')].find(el=>el.dataset.act===act && el.dataset.value===value && (act!=='chart'||el.classList.contains('faro-mode')===btn.classList.contains('faro-mode')))?.focus({preventScroll:true});
}
let faroDrag;
document.addEventListener('pointerdown', e=>{
  const viewport=e.target.closest('.faro-scroll,.plan-viewport');
  if (!viewport||e.pointerType!=='mouse'||e.button!==0||e.target.closest('button')) return;
  faroDrag={viewport,id:e.pointerId,x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};
  if (!viewport.classList.contains('plan-viewport')) viewport.setPointerCapture(e.pointerId);
});
document.addEventListener('pointermove', e=>{
  if (!faroDrag||e.pointerId!==faroDrag.id) return;
  const {viewport,x,y,left,top}=faroDrag;
  if (!viewport.hasPointerCapture(e.pointerId)) {
    if (Math.hypot(e.clientX-x,e.clientY-y)<5 || !(e.buttons&1)) return;
    viewport.setPointerCapture(e.pointerId);
  }
  viewport.scrollLeft=left+x-e.clientX;
  viewport.scrollTop=top+y-e.clientY;
});
for (const name of ['pointerup','pointercancel','lostpointercapture']) {
  document.addEventListener(name, e=>{if(faroDrag?.id===e.pointerId) faroDrag=null;});
}
document.addEventListener('click',e=>{
  if (e.target.closest('.skip')) { e.preventDefault(); $('#main').focus(); return; }
  const btn=e.target.closest('[data-act]');
  if (btn) {e.preventDefault();handle(btn);}
  else if (e.target===modal) {
    const r=modal.getBoundingClientRect();
    if (e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) close();
  }
});
modal.addEventListener('cancel',e=>{e.preventDefault();close();});
document.addEventListener('keydown',e=>{
  if (ui.plan.expanded&&!modal.open&&e.key==='Escape') {
    e.preventDefault();
    $('.plan-expand').click();
    return;
  }
  if (e.target.id==='plan-query' && e.key==='Enter' && !e.isComposing && e.target.value.trim()) {
    e.preventDefault();
    $('.plan-row')?.click();
    return;
  }
  if (modal.open && modal.classList.contains('search-dialog') && !e.isComposing && ['ArrowDown','ArrowUp'].includes(e.key)) {
    e.preventDefault();
    const items=[$('#query'),...modal.querySelectorAll('#results button')];
    const pos=items.indexOf(e.target);
    items[Math.min(items.length-1,Math.max(0,pos+(e.key==='ArrowDown'?1:-1)))].focus();
    return;
  }
  if (e.target.id==='query' && e.key==='Enter' && !e.isComposing && e.target.value.trim()) {
    e.preventDefault();
    $('#results button')?.click();
    return;
  }
  if ((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k') {
    e.preventDefault(); if (!modal.open && !$('#edit[open]')) search();
  }
});
document.addEventListener('input',e=>{
  if (e.target.id==='plan-query') {
    ui.plan.query=e.target.value;
    $('.plan-layout').classList.toggle('searching',Boolean(ui.plan.query.trim()));
    $('#plan-directory').innerHTML=planDirectory(ui.plan);
  }
  if (e.target.id==='query') refreshSearch(e.target.value);
  if (e.target.closest('#editor')) dirty=true;
  if (e.target.name==='title') e.target.setCustomValidity('');
});
document.addEventListener('change',e=>{
  const el=e.target;
  if (el.form?.id==='filters') updateFilterCount(el.form);
  if (el.id==='agenda-date' && el.validity.valid && validDate(el.value)) {ui.date=el.value;render();$('.weekday.active')?.focus({preventScroll:true});}
  if (el.name==='date' && $('#repeat')) {
    $('#repeat').disabled=el.value!==clock.date;
    if ($('#repeat').disabled) $('#repeat').checked=false;
  }
});
document.addEventListener('submit',e=>{
  e.preventDefault();
  const el=e.target;
  if (el.closest('.pedidos')) return;
  const fields=Object.fromEntries(new FormData(el));
  if (el.id==='filters') {
    Object.assign(ui,fields); dismiss(); render();
    $('.filter-btn').focus({preventScroll:true});
    return;
  }
  if (el.id==='profile-form') {
    update('Perfil guardado.',()=>{state.name=fields.name.trim();});
    return;
  }
  if (el.id!=='editor') return;
  const previous=findRecord(el.dataset.id);
  if (!fields.title.trim()) {
    el.elements.title.setCustomValidity('Indica um título.'); el.elements.title.reportValidity(); return;
  }
  const kind=el.dataset.kind;
  const item={
    id:previous?.id||crypto.randomUUID(),kind,
    date:fields.date||previous?.date||clock.date, time:fields.time||'',
    status:Number(fields.status??previous?.status??0),
    title:fields.title.trim(),body:fields.body.trim(),zone:fields.zone||ZONES[0],
    priority:Number(fields.priority??1),routine:previous?.routine||'',closed:previous?.closed||''
  };
  if (!validDate(item.date)) return toast('Indica uma data válida.');
  setStatus(item,item.status,clock.date);
  const oldRoutine = item.routine && item.date!==clock.date;
  if (!previous && kind==='task') resetFilter('all');
  if (ui.page==='agenda' && item.date!==ui.date) ui.date=item.date;
  if (ui.page==='ronda' && ui.roundZone && kind==='task') ui.roundZone=item.zone;
  if (!previous && kind!=='task') ui.list='open';
  const confirmation = {task:'Tarefa guardada.',issue:'Ocorrência guardada.',note:'Nota guardada.'};
  update(confirmation[kind],()=>{
    if (oldRoutine) Object.assign(previous,item);
    else putRecord(state,item,fields.repeat==='on'&&item.date===clock.date);
  },true);
  if (!previous && kind==='task' && item.date>clock.date && ui.page!=='agenda') {
    ui.date=item.date; go('agenda',true);
  }
});
$('#import').addEventListener('change',async e=>{
  const file=e.target.files[0]; e.target.value='';
  if (!file) return;
  try {
    if (file.size>12*1024*1024) throw Error();
    restore=parseBackup(await file.text());
    if (blocked||conflict) throw Error();
    pop('Restaurar cópia?',`<p class="paragraph">Os dados atuais serão substituídos por ${restore.records.length} registos do ficheiro ${html(file.name)}. Guarda uma cópia dos dados atuais antes de continuar.</p>
    <div class="actions">${button('download','Guardar cópia','Download','secondary')}${button('confirm-import','Restaurar','','primary')}</div>`);
  } catch {toast('Cópia inválida, demasiado grande ou armazenamento indisponível.');}
});
route();

if (!privateHost && 'serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js', {scope:'./', updateViaCache:'none'})
    .catch(()=>console.warn('Sem cache offline. O painel continua disponível com ligação à internet.'));
}

if(privateHost)window.addEventListener('pageshow',event=>{
  if(event.persisted)fetch('/sessao',{cache:'no-store'}).then(r=>{if(r.status!==204)location.replace('/entrar');}).catch(()=>location.replace('/entrar'));
});
