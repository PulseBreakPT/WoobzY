import {label, now, shift, shiftMonth, validDate} from './model.js';

const selector='input[type="date"],input[type="time"]';
const controls=new WeakMap();
let current=null,serial=0;
const two=n=>String(n).padStart(2,'0');
const monthOf=value=>value.slice(0,7)+'-01';
const symbols={date:'CalendarDays',time:'Clock3'};
const months=new Intl.DateTimeFormat('pt-PT',{month:'long',year:'numeric',timeZone:'UTC'});
const svg=(name)=>'<svg class="icon" aria-hidden="true" width="17" height="17"><use href="#i-'+name+'"></use></svg>';
export function parseDateText(text) {
  const clean=String(text).trim();
  if(!clean)return '';
  let value=clean;
  const local=/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(clean)||/^(\d{2})(\d{2})(\d{4})$/.exec(clean);
  if(local)value=local[3]+'-'+local[2].padStart(2,'0')+'-'+local[1].padStart(2,'0');
  return validDate(value)?value:null;
}
export function parseTimeText(text) {
  const clean=String(text).trim();
  if(!clean)return '';
  const parts=/^(\d{1,2})[:h](\d{2})$/i.exec(clean)||/^(\d{1,2})(\d{2})$/.exec(clean);
  if(!parts||Number(parts[1])>23||Number(parts[2])>59)return null;
  return two(Number(parts[1]))+':'+parts[2];
}
export function allowedDate(date,min='',max='') {
  return validDate(date)&&(!min||date>=min)&&(!max||date<=max);
}
export function pickerDays(month) {
  const first=new Date(month+'T12:00Z');
  const lead=(first.getUTCDay()+6)%7;
  const last=new Date(first);
  last.setUTCMonth(first.getUTCMonth()+1,0);
  const count=Math.ceil((lead+last.getUTCDate())/7)*7;
  return Array.from({length:count},(_,i)=>{
    const date=shift(month,i-lead);
    return validDate(date)?date:null;
  });
}
const localDate=value=>value.split('-').reverse().join('/');
function present(control) {
  const {input,button,value}=control;
  const raw=input.value;
  const display=control.kind==='date'&&raw?(input.id==='agenda-date'?label(raw,{month:'long',year:'numeric'}):localDate(raw)):raw;
  const caption=display||(control.kind==='date'?'Escolher data':'Sem hora');
  if(value.textContent!==caption)value.textContent=caption;
  if(button.disabled!==(input.readOnly||input.matches(':disabled')))button.disabled=input.readOnly||input.matches(':disabled');
}
function place(menu){
  const r=menu.button.getBoundingClientRect(), left=8, pad=8, gap=6;
  const w=Math.min(340,innerWidth-left-pad);
  menu.panel.style.width=w+'px';
  menu.panel.style.left=Math.max(left,Math.min(r.left,innerWidth-w-pad))+'px';
  menu.panel.style.maxHeight=Math.max(100,innerHeight-2*pad)+'px';
  const need=menu.panel.offsetHeight;
  const top=r.bottom+gap+need<innerHeight-pad?r.bottom+gap:
    r.top-gap-need>pad?r.top-gap-need:Math.max(pad,(innerHeight-need)/2);
  menu.panel.style.top=top+'px';
}
function close(menu=current,restore=false) {
  if(!menu)return;
  if(menu.topLayer&&menu.panel.matches(':popover-open'))menu.panel.hidePopover();
  else menu.panel.hidden=true;
  menu.button.setAttribute('aria-expanded','false');
  if(current===menu)current=null;
  if(restore&&menu.button.isConnected)menu.button.focus({preventScroll:true});
}
function monthButton(picker,delta,caption,symbol) {
  const next=shiftMonth(picker.month,delta);
  const last=validDate(next)?pickerDays(next).filter(x=>x&&monthOf(x)===next).at(-1):'';
  const {min,max}=picker.input;
  const disabled=(min&&last<min)||(max&&next>max)||!validDate(next);
  return '<button type="button" class="btn icon-btn" data-month="'+delta+'" aria-label="'+caption+'" '+(disabled?'disabled':'')+'>'+svg(symbol)+'</button>';
}
function draw(picker) {
  if(picker.kind==='date'){
    const today=now().date, input=picker.input;
    const caption=months.format(new Date(picker.month+'T12:00Z'));
    const days=pickerDays(picker.month).map(date=>{
      if(!date)return '<span aria-hidden="true"></span>';
      const outside=monthOf(date)!==picker.month;
      return '<button type="button" data-day="'+date+'" aria-label="'+label(date)+'" aria-pressed="'+(date===input.value)+'" '+
        (date===today?'aria-current="date" ':'')+(outside?'class="outside" ':'')+
        (!allowedDate(date,input.min,input.max)?'disabled ':'')+'>'+Number(date.slice(8))+'</button>';
    }).join('');
    picker.panel.innerHTML='<div class="picker-head">'+monthButton(picker,-1,'Mês anterior','ChevronLeft')+
      '<strong aria-live="polite">'+caption+'</strong>'+monthButton(picker,1,'Mês seguinte','ChevronRight')+'</div>'+
      '<div class="picker-calendar" role="group" aria-label="Dias do mês">'+['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'].map(x=>'<span aria-hidden="true">'+x+'</span>').join('')+days+'</div>'+
      '<label>Escrever data <input inputmode="numeric" autocomplete="off" placeholder="DD/MM/AAAA" maxlength="10" data-typed></label>'+
      '<p class="picker-error" role="alert"></p>'+
      '<div class="picker-actions">'+(allowedDate(today,input.min,input.max)?'<button type="button" class="btn secondary" data-day="'+today+'">Hoje</button>':'')+
      (!input.required&&input.id!=='agenda-date'?'<button type="button" class="btn text-btn" data-clear>Sem data</button>':'')+
      '<button type="button" class="btn primary" data-apply>Aplicar</button></div>';
  } else {
    picker.panel.innerHTML='<div class="picker-time-head"><strong>Escolher hora</strong><span>Formato de 24 horas</span></div>'+
      '<label>Escrever hora <input inputmode="numeric" autocomplete="off" placeholder="HH:MM" maxlength="5" data-typed></label>'+
      '<div class="picker-time-options" role="group" aria-label="Sugestões de hora"></div>'+
      '<p class="picker-error" role="alert"></p>'+
      '<div class="picker-actions"><button type="button" class="btn secondary" data-now>Agora</button>'+
      (!picker.input.required?'<button type="button" class="btn text-btn" data-clear>Sem hora</button>':'')+
      '<button type="button" class="btn primary" data-apply>Aplicar</button></div>';
    const suggested=['08:00','08:30','09:00','12:00','14:00','17:00','18:00','20:00'];
    for(const time of suggested) {
      const btn=document.createElement('button');btn.type='button';btn.className='btn secondary';
      btn.dataset.time=time;btn.textContent=time;picker.panel.querySelector('.picker-time-options').append(btn);
    }
  }
  picker.panel.querySelector('[data-typed]').value=picker.input.value ?
    (picker.kind==='date'?localDate(picker.input.value):picker.input.value) : '';
}
function apply(picker,value) {
  const {input,panel,kind}=picker;
  const valid=value!==null&&(value!==''||(!input.required&&input.id!=='agenda-date'))&&
    (value===''||(kind==='date'?allowedDate(value,input.min,input.max):parseTimeText(value)===value));
  if(!valid) {
    panel.querySelector('.picker-error').textContent=kind==='date'?'Indica uma data válida dentro do intervalo permitido.':'Indica uma hora válida entre 00:00 e 23:59.';
    panel.querySelector('[data-typed]').focus({preventScroll:true});
    return;
  }
  const old=input.value;
  input.value=value;
  if(!input.validity.valid) {
    input.value=old;
    panel.querySelector('.picker-error').textContent='O valor está fora do intervalo permitido.';
    return;
  }
  present(picker);close(picker,true);
  if(input.value!==old){
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new Event('change',{bubbles:true}));
  }
}
function open(picker,edit=false) {
  if(picker.button.disabled)return;
  if(current&&current!==picker)close();
  document.dispatchEvent(new Event('woobzy:close-site-select'));
  picker.month=monthOf(picker.kind==='date'&&picker.input.value?picker.input.value:now().date);
  current=picker;
  draw(picker);
  picker.button.setAttribute('aria-expanded','true');
  if(picker.topLayer)picker.panel.showPopover();else picker.panel.hidden=false;
  place(picker);
  if(edit)picker.panel.querySelector('[data-typed]').focus({preventScroll:true});
  // O toque não abre o teclado enquanto só se está a escolher no calendário.
  else (picker.panel.querySelector('[aria-pressed=true]:not(:disabled)')||
    picker.panel.querySelector('button:not(:disabled)'))?.focus({preventScroll:true});
}
function enhance(input) {
  const kind=input.type, wrap=document.createElement('span'), button=document.createElement('button'),
    value=document.createElement('span'), panel=document.createElement('div');
  const labelNode=input.closest('label');
  const rawLabel=labelNode?[...labelNode.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim():'';
  const accessible=input.getAttribute('aria-label')||rawLabel||labelNode?.querySelector(':scope > span')?.textContent?.trim()||(kind==='date'?'Data':'Hora');
  wrap.className='site-picker';button.className='ui-select-trigger picker-trigger';button.type='button';
  button.innerHTML=svg(symbols[kind]);
  button.append(value);
  button.insertAdjacentHTML('beforeend',svg('ChevronDown'));
  panel.className='ui-select-content picker-panel';
  panel.id='woobzy-picker-'+(++serial);
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-label',kind==='date'?'Calendário de '+accessible.toLowerCase():'Seletor de hora');
  button.setAttribute('aria-haspopup','dialog');
  button.setAttribute('aria-expanded','false');
  button.setAttribute('aria-controls',panel.id);
  button.setAttribute('aria-label',accessible);
  value.id=panel.id+'-value';
  button.setAttribute('aria-describedby',value.id);
  const topLayer=typeof panel.showPopover==='function';
  if(topLayer)panel.setAttribute('popover','manual');else panel.hidden=true;
  wrap.append(button,panel);
  input.classList.add('site-picker-model');input.setAttribute('aria-hidden','true');input.tabIndex=-1;
  input.after(wrap);
  const picker={input,kind,wrap,button,value,panel,topLayer};
  controls.set(input,picker);
  present(picker);
  for(const name of ['input','change'])input.addEventListener(name,()=>present(picker));
  input.addEventListener('invalid',e=>{
    e.preventDefault();open(picker,true);
    panel.querySelector('.picker-error').textContent='Preenche este campo antes de guardar.';
  });
  button.addEventListener('click',e=>{e.preventDefault();if(current===picker)close(picker);else open(picker);});
  panel.addEventListener('click',e=>{
    const action=e.target.closest('button');
    if(!action||action.disabled)return;
    const {day,month,time}=action.dataset;
    if(day||time){apply(picker,day||time);return;}
    if(month){
      picker.month=monthOf(shiftMonth(picker.month,Number(month)));
      draw(picker);place(picker);
      (panel.querySelector('[data-month="'+month+'"]:not(:disabled)')||panel.querySelector('[data-typed]')).focus({preventScroll:true});
      return;
    }
    if(action.hasAttribute('data-clear'))apply(picker,'');
    if(action.hasAttribute('data-now'))apply(picker,now().time);
    if(action.hasAttribute('data-apply')){
      const text=panel.querySelector('[data-typed]').value;
      apply(picker,kind==='date'?parseDateText(text):parseTimeText(text));
    }
  });
  panel.addEventListener('input',e=>{
    if(e.target.matches('[data-typed]')){e.stopPropagation();panel.querySelector('.picker-error').textContent='';}
  });
  panel.addEventListener('keydown',e=>{
    if(e.key==='Enter'&&e.target.matches('[data-typed]')){
      e.preventDefault();panel.querySelector('[data-apply]').click();return;
    }
    if(!e.target.dataset.day||!e.target.closest('.picker-calendar'))return;
    const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key];
    if(!delta)return;
    e.preventDefault();
    const next=shift(e.target.dataset.day,delta);
    if(!allowedDate(next,input.min,input.max))return;
    if(monthOf(next)!==picker.month){picker.month=monthOf(next);draw(picker);place(picker);}
    panel.querySelector('.picker-calendar [data-day="'+next+'"]')?.focus({preventScroll:true});
  });
}
function sync() {
  for(const input of document.querySelectorAll(selector)){
    if(!controls.has(input))enhance(input);
    else present(controls.get(input));
  }
}
export function installSiteDateTime(){
  sync();
  new MutationObserver(records=>{
    if(current&&(!current.button.isConnected||current.button.closest('dialog:not([open])')))close();
    if(records.some(r=>r.type==='attributes'&&r.target.matches('dialog,'+selector)||
      r.type==='childList'&&[...r.addedNodes].some(n=>n instanceof Element&&(n.matches(selector)||n.querySelector(selector)))))sync();
  }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open','disabled','readonly','required']});
  document.addEventListener('reset',()=>queueMicrotask(sync),true);
  for(const name of ['pointerdown','focusin']) document.addEventListener(name,e=>{if(current&&!current.wrap.contains(e.target))close();},true);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&current){e.preventDefault();e.stopImmediatePropagation();close(current,true);}
  },true);
  document.addEventListener('scroll',e=>{if(current&&!current.panel.contains(e.target))place(current);},true);
  window.addEventListener('resize',()=>{if(current)place(current);});
}
