// Adaptação do padrão Select do shadcn/ui a HTML/JS: o <select> preserva a integração com FormData.
const enhanced = new WeakMap();
let current = null;
let sequence = 0;
const icon = (id, size=16) => {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'), use=document.createElementNS(ns,'use');
  svg.setAttribute('class','icon');
  svg.setAttribute('width',size); svg.setAttribute('height',size);
  svg.setAttribute('aria-hidden','true');
  use.setAttribute('href','#i-'+id);
  svg.append(use);
  return svg;
};
const fold = value => value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLocaleLowerCase('pt-PT');
const isDisabled = option => option.disabled || Boolean(option.closest('optgroup')?.disabled);
function accessibleLabel(select) {
  const label=select.getAttribute('aria-label') || Array.from(select.labels??[]).map(el=>
    Array.from(el.childNodes).filter(node=>node.nodeType===3).map(node=>node.textContent).join(' ').trim()
    || el.querySelector('span:not(.select):not(.ui-select)')?.textContent?.trim()
  ).filter(Boolean).join(' ');
  return label || 'Selecionar opção';
}
function place(menu) {
  const r=menu.trigger.getBoundingClientRect(), gap=6, inset=8;
  const w=Math.min(r.width,innerWidth-2*inset);
  const below=innerHeight-r.bottom-gap-inset, above=r.top-gap-inset;
  const height=Math.min(320,Math.max(above,below));
  const top=below>=Math.min(220,menu.popup.scrollHeight)||below>=above;
  const available=Math.max(40,top?below:above);
  const cap=Math.min(320,Math.max(40,height),available);
  menu.popup.style.width=w+'px';
  menu.popup.style.maxHeight=cap+'px';
  menu.popup.style.left=Math.max(inset,Math.min(r.left,innerWidth-w-inset))+'px';
  menu.popup.style.top=Math.max(inset,top?r.bottom+gap:r.top-gap-menu.popup.offsetHeight)+'px';
}
function refresh(menu) {
  const {trigger,select,text}=menu;
  const label=select.selectedOptions[0]?.label || 'Selecionar…';
  if(text.textContent!==label) text.textContent=label;
  const disabled=select.matches(':disabled');
  if(trigger.disabled!==disabled) trigger.disabled=disabled;
}
function close(menu=current) {
  if(!menu) return;
  if(menu.topLayer&&menu.popup.matches(':popover-open')) menu.popup.hidePopover();
  else menu.popup.hidden=true;
  menu.trigger.setAttribute('aria-expanded','false');
  menu.trigger.removeAttribute('aria-activedescendant');
  if(current===menu) current=null;
}
function highlight(menu,index) {
  menu.active=index;
  menu.rows.forEach((row,i)=>row.toggleAttribute('data-highlighted',i===index));
  const target=menu.rows[index];
  if(target) {
    menu.trigger.setAttribute('aria-activedescendant',target.id);
    // Mover só a lista, não o fundo nem a janela.
    const inset=target.offsetTop, end=inset+target.offsetHeight;
    if(inset<menu.popup.scrollTop) menu.popup.scrollTop=inset;
    if(end>menu.popup.scrollTop+menu.popup.clientHeight) menu.popup.scrollTop=end-menu.popup.clientHeight;
  } else menu.trigger.removeAttribute('aria-activedescendant');
}
function open(menu,edge='first') {
  if(menu.trigger.disabled) return;
  if(current&&current!==menu) close();
  menu.options=Array.from(menu.select.options);
  menu.enabled=menu.options.flatMap((opt,i)=>isDisabled(opt)?[]:[i]);
  menu.rows=menu.options.map((opt,i)=>{
    const row=document.createElement('button'), label=document.createElement('span');
    row.type='button'; row.tabIndex=-1;
    row.className='ui-select-option'; row.id=menu.popup.id+'-'+i; row.dataset.option=String(i);
    row.setAttribute('role','option'); row.setAttribute('aria-selected',String(opt.selected));
    if(isDisabled(opt)) row.setAttribute('aria-disabled','true');
    label.textContent=opt.label;
    row.append(label,icon('Check'));
    return row;
  });
  menu.popup.replaceChildren(...menu.rows);
  if(!menu.rows.length) return;
  menu.popup.scrollTop=0; menu.typed='';
  current=menu;
  menu.trigger.setAttribute('aria-expanded','true');
  if(menu.topLayer) menu.popup.showPopover();
  else menu.popup.hidden=false;
  place(menu);
  const selected=menu.select.selectedIndex;
  highlight(menu,menu.enabled.includes(selected)?selected:
    (edge==='last'?menu.enabled.at(-1):menu.enabled[0])??-1);
}
function choose(menu,index) {
  const option=menu.options[index];
  if(!option||isDisabled(option)||!option.isConnected) return;
  const changed=menu.select.selectedIndex!==index;
  menu.select.selectedIndex=index;
  close(menu); refresh(menu);
  menu.trigger.focus({preventScroll:true});
  if(changed) {
    menu.select.dispatchEvent(new Event('input',{bubbles:true}));
    menu.select.dispatchEvent(new Event('change',{bubbles:true}));
  }
}
function keydown(menu,e) {
  if(e.ctrlKey||e.metaKey||e.altKey||e.isComposing) return;
  const keys=['ArrowDown','ArrowUp','Home','End','Enter',' ','Escape','Tab'];
  const typeahead=e.key.length===1&&!keys.includes(e.key);
  if(!keys.includes(e.key)&&!typeahead) return;
  const isOpen=current===menu;
  if(e.key==='Tab') {if(isOpen) close(menu);return;}
  if(e.key==='Escape') {
    if(isOpen){e.preventDefault();e.stopPropagation();close(menu);}
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  if(!isOpen) {
    open(menu,e.key==='ArrowUp'||e.key==='End'?'last':'first');
    if(!typeahead&&e.key!=='Home'&&e.key!=='End') return;
  }
  if(current!==menu) return;
  const items=menu.enabled, i=items.indexOf(menu.active);
  switch(e.key) {
    case 'Enter': case ' ': choose(menu,menu.active);return;
    case 'ArrowDown': highlight(menu,items[Math.min(items.length-1,i+1)]??-1);return;
    case 'ArrowUp': highlight(menu,items[i<0?items.length-1:Math.max(0,i-1)]??-1);return;
    case 'Home': highlight(menu,items[0]??-1);return;
    case 'End': highlight(menu,items.at(-1)??-1);return;
    default: {
      const now=performance.now(), char=fold(e.key);
      menu.typed=(now-menu.lastKey>650?'':menu.typed)+char; menu.lastKey=now;
      const repeat=Array.from(menu.typed).every(c=>c===char);
      const query=repeat?char:menu.typed;
      const start=query.length===1?i+1:Math.max(0,i);
      const found=[...items.slice(start),...items.slice(0,start)].find(j=>fold(menu.options[j].label).startsWith(query));
      if(found!==undefined) highlight(menu,found);
    }
  }
}
function enhance(select) {
  if(enhanced.has(select)||select.multiple||select.size>1) return;
  const wrap=document.createElement('span'), trigger=document.createElement('button'),
    text=document.createElement('span'), popup=document.createElement('div');
  const label=accessibleLabel(select);
  wrap.className='ui-select';
  trigger.className='ui-select-trigger';
  trigger.type='button';
  trigger.setAttribute('role','combobox');
  trigger.setAttribute('aria-expanded','false');
  trigger.setAttribute('aria-label',label);
  trigger.setAttribute('aria-haspopup','listbox');
  popup.className='ui-select-content';
  popup.id='woobzy-select-'+(++sequence);
  popup.setAttribute('role','listbox');
  popup.setAttribute('aria-label',label);
  trigger.setAttribute('aria-controls',popup.id);
  text.id=popup.id+'-value';
  trigger.setAttribute('aria-describedby',text.id);
  const topLayer=typeof popup.showPopover==='function';
  if(topLayer) popup.setAttribute('popover','manual');
  else popup.hidden=true;
  trigger.append(text,icon('ChevronDown'));
  wrap.append(trigger,popup);
  const menu={select,trigger,text,popup,wrap,topLayer,rows:[],options:[],typed:'',lastKey:-Infinity,active:-1};
  enhanced.set(select,menu);
  select.classList.add('ui-select-model');
  select.setAttribute('aria-hidden','true');
  select.tabIndex=-1;
  select.after(wrap);
  refresh(menu);
  trigger.addEventListener('keydown',e=>keydown(menu,e));
  trigger.addEventListener('click',e=>{e.preventDefault();if(current===menu) close(menu);else open(menu);});
  trigger.addEventListener('focus',()=>refresh(menu));
  popup.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.target.closest('[data-option]')) e.preventDefault();});
  popup.addEventListener('click',e=>{const row=e.target.closest('[data-option]');if(row) choose(menu,Number(row.dataset.option));});
  select.addEventListener('change',()=>refresh(menu));
  select.addEventListener('input',()=>refresh(menu));
}
export function syncSiteSelects(root=document) {
  for(const select of root.querySelectorAll('select')) {
    if(!enhanced.has(select)) enhance(select);
    const menu=enhanced.get(select); if(menu) refresh(menu);
  }
}
export function installSiteSelects() {
  syncSiteSelects();
  document.addEventListener('woobzy:close-site-select',()=>close());
  // A aplicação recria as vistas e os diálogos; beneficia também os menus adicionados no futuro.
  const watcher=new MutationObserver(records=>{
    if(current&&(!current.trigger.isConnected || current.trigger.closest('dialog:not([open])'))) close();
    if(records.some(r=>r.type==='attributes'&&r.target.matches('dialog,select') ||
      r.type==='childList'&&([...r.addedNodes].some(n=>n instanceof Element&&(n.matches('select,option')||n.querySelector('select')))||
      r.target instanceof HTMLSelectElement))) syncSiteSelects();
  });
  watcher.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open','disabled']});
  document.addEventListener('reset',()=>queueMicrotask(()=>syncSiteSelects()),true);
  for(const name of ['pointerdown','focusin']) document.addEventListener(name,e=>{if(current&&!current.wrap.contains(e.target)) close();},true);
  document.addEventListener('scroll',e=>{if(current&&e.target!==current.popup&&!current.popup.contains(e.target)) place(current);},true);
  window.addEventListener('resize',()=>{if(current) place(current);});
}
