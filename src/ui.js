// Componentes partilhados pelas vistas, pelo cofre e pelo plano anual.
export const html = str => String(str??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export const icon = (name,size=20) => `<svg class="icon" aria-hidden="true" width="${size}" height="${size}"><use href="#i-${name}"/></svg>`;
export function button(act,title,ic='',style='secondary',value='',id='',attrs='') {
  return `<button type="button" class="btn ${style}" data-act="${act}" data-value="${html(value)}" data-id="${html(id)}" ${attrs}>${ic?icon(ic):''}${html(title)}</button>`;
}
export function empty(ic,title,text,cta='') {
  return `<div class="empty"><span class="empty-icon">${icon(ic,32)}</span><h3>${html(title)}</h3><p>${html(text)}</p>${cta}</div>`;
}

// Os atributos e variantes são definidos pelas vistas. Os dados são sempre texto.
export function metric(title,ic,value,tone,attrs,suffix='',extra='') {
  return `<button type="button" class="metric ${tone}${String(value).length+suffix.length>5?' dense':''}" ${attrs}>
    <span class="stat-label">${html(title)}</span>${icon(ic,19)}
    <strong>${html(value)}${suffix?`<small>${html(suffix)}</small>`:''}</strong>
    ${extra?`<span class="percentage">${html(extra)}</span>`:''}
  </button>`;
}

// A percentagem é legível mesmo sem ver a cor ou o arco.
export function dial({percent}) {
  return `<span class="dial"><svg viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="32" cy="32" r="28"/>
    <circle cx="32" cy="32" r="28" pathLength="100" stroke-dasharray="${percent} 100"/>
  </svg><strong>${percent}%</strong></span>`;
}

// No Android o teclado e o zoom podem reduzir só a janela visual.
export function positionPopup(trigger,panel,kind) {
  const box=trigger.getBoundingClientRect();
  const viewport=window.visualViewport;
  const left=(viewport?.offsetLeft||0)+8, top=(viewport?.offsetTop||0)+8;
  const width=(viewport?.width||window.innerWidth)-16, height=(viewport?.height||window.innerHeight)-16;
  const picker=kind==='picker';
  const w=Math.min(width,picker?340:Math.max(200,box.width));
  panel.style.width=w+'px';
  panel.style.left=Math.max(left,Math.min(box.left,left+width-w))+'px';
  const below=top+height-box.bottom-6,above=box.top-6-top;
  const side=Math.max(above,below);
  // Um calendário pode ocupar o centro. Uma lista curta fica junto ao campo.
  panel.style.maxHeight=(picker?height:Math.min(height,320,side<100?height:side))+'px';
  const need=panel.offsetHeight;
  const y=below>=need?box.bottom+6:above>=need?box.top-6-need:top+(height-need)/2;
  panel.style.top=Math.max(top,Math.min(y,top+height-need))+'px';
}

export function onViewportChange(reposition) {
  window.addEventListener('resize',reposition);
  window.visualViewport?.addEventListener('resize',reposition);
  window.visualViewport?.addEventListener('scroll',reposition);
}
