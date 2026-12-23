// Regras partilhadas: datas no fuso da empresa, formatos, prazos e cores da marca.
const civil = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Lisbon', year:'numeric', month:'2-digit',
  day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
});
export function now(value = new Date()) {
  const {year, month, day, hour, minute} = Object.fromEntries(
    civil.formatToParts(value).map(part => [part.type, part.value])
  );
  return {date: [year, month, day].join('-'), time: [hour, minute].join(':')};
}
export function shift(date, days) {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
// A mudança de mês preserva o dia, limitado ao último dia do mês de destino.
export function shiftMonth(date, offset) {
  const first=new Date(date.slice(0,7)+'-01T12:00Z');
  first.setUTCMonth(first.getUTCMonth()+offset+1,0);
  first.setUTCDate(Math.min(first.getUTCDate(),Number(date.slice(8))));
  return first.toISOString().slice(0,10);
}
export function label(date, options = {dateStyle:'full'}) {
  const result = new Date(date + 'T12:00:00Z').toLocaleDateString('pt-PT', {...options, timeZone:'Europe/Lisbon'});
  return result.charAt(0).toUpperCase() + result.slice(1);
}
export function validDate(date) {
  return typeof date === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(date)) && shift(date,0) === date;
}
export const fold = text => String(text??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
export const localDate = date => date ? date.split('-').reverse().join('/') : '';
const shortDay = new Intl.DateTimeFormat('pt-PT',{day:'numeric',month:'short',timeZone:'Europe/Lisbon'});
export const dateShort = date => shortDay.format(new Date(date+'T12:00:00Z')).replace(' de ',' ').replace('.','');
const stamp = new Intl.DateTimeFormat('pt-PT',{timeZone:'Europe/Lisbon',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
export const dateTime = iso => iso ? stamp.format(new Date(iso)) : '';
const euros = new Intl.NumberFormat('pt-PT',{style:'currency',currency:'EUR'});
export const money = value => euros.format(Number(value)||0);
// Uma encomenda reconhece-se pelo cliente e pelos artigos; não tem título próprio.
export const orderClient = order => order.customer_name || 'Sem cliente';
export function orderGoods(order) {
  const names = (order.items || []).filter(item => !item.shipping).map(item => item.name).filter(Boolean);
  if (!names.length) return 'Sem artigos detalhados';
  return names[0] + (names.length > 1 ? ` + ${names.length - 1} ${names.length === 2 ? 'artigo' : 'artigos'}` : '');
}
export const orderLabel = order => [order.number,order.customer_name].filter(Boolean).join(' · ');
export const quantity = value => new Intl.NumberFormat('pt-PT',{maximumFractionDigits:3}).format(Number(value)||0);
export const initials = name => String(name||'').trim().split(/\s+/).slice(0,2).map(part=>Array.from(part)[0]||'').join('').toUpperCase() || '?';
export function fileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return Math.round(bytes/1024) + ' KB';
  return (bytes/1048576).toFixed(1).replace('.',',') + ' MB';
}
export function ago(iso, reference = new Date()) {
  const minutes = Math.max(0, Math.round((reference - new Date(iso)) / 60000));
  if (minutes < 1) return 'agora';
  if (minutes < 60) return 'há ' + minutes + ' min';
  if (minutes < 1440) return 'há ' + Math.floor(minutes/60) + ' h';
  const days = Math.floor(minutes/1440);
  return days === 1 ? 'ontem' : days < 30 ? 'há ' + days + ' dias' : dateTime(iso).slice(0,10);
}

// Situação de uma encomenda face ao prazo: fechada, em atraso, para hoje ou em aberto.
export function duePeriod(order, today) {
  if (order.delivery_completed) return 'delivered';
  if (order.is_closed) return 'closed';
  if (order.due_date && order.due_date < today) return 'late';
  if (order.due_date === today) return 'today';
  return 'open';
}
export function dueText(order, today) {
  if (order.delivery_completed) return order.delivery_required ? 'Entrega concluída' : 'Levantamento concluído';
  if (!order.due_date) return 'Sem prazo';
  const period = duePeriod(order, today);
  const lateDays = period === 'late' ? Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(order.due_date + 'T12:00:00Z')) / 86400000) : 0;
  const prefix = period==='late' ? `${lateDays} ${lateDays === 1 ? 'dia' : 'dias'} em atraso · ` : period==='today' ? 'Hoje · ' :
    period==='open' && order.due_date===shift(today,1) ? 'Amanhã · ' : '';
  return prefix + localDate(order.due_date);
}

export const ROLE_LABELS = {admin:'Administrador', manager:'Gestor', member:'Colaborador'};
export const ACCESS = [
  ['view_all_edit_own','Vê todas, edita as suas','Pode consultar todas as encomendas da empresa e alterar apenas as que lhe estão atribuídas.'],
  ['own_only','Só vê e edita as suas','As encomendas de outros colegas ficam ocultas na lista, na pesquisa e no painel.'],
  ['edit_all','Vê e edita todas','Pode alterar e atribuir qualquer encomenda da empresa.']
];
export const TONES = [['neutral','Cinzento'],['blue','Azul'],['amber','Âmbar'],['red','Vermelho'],['green','Verde']];
export const PALETTES = [
  ['Rubi','#c7102e','#ffda08'], ['Oceano','#1257a6','#ffc94d'], ['Floresta','#11704b','#f4d35e'],
  ['Ameixa','#7a2a8f','#ffd166'], ['Grafite','#3c4350','#ffd400'], ['Terracota','#b4471f','#f9d976']
];
export const DEFAULT_BRAND = {primary:'#c7102e', accent:'#ffda08'};

// Cores: a empresa escolhe duas e a interface ajusta-as para manter o contraste do texto.
const channels = hex => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16));
export const validHex = value => /^#[0-9a-f]{6}$/i.test(value||'');
export function mix(a, b, weight) {
  const x=channels(a), y=channels(b);
  return '#' + x.map((v,i)=>Math.round(v+(y[i]-v)*weight).toString(16).padStart(2,'0')).join('');
}
function luminance(hex) {
  const [r,g,b]=channels(hex).map(v=>{ const c=v/255; return c<=.03928?c/12.92:((c+.055)/1.055)**2.4; });
  return .2126*r+.7152*g+.0722*b;
}
export function contrast(a, b) {
  const [hi,lo]=[luminance(a),luminance(b)].sort((x,y)=>y-x);
  return (hi+.05)/(lo+.05);
}
function adjust(color, target, against, ratio) {
  let result=color;
  for (let i=0; i<30 && contrast(result,against)<ratio; i++) result=mix(result,target,.07);
  return result;
}
export function brandTheme(primary, accent) {
  const carbon='#252122', paper='#ffffff', darkPaper='#252223';
  const red=adjust(primary,'#000000',paper,4.6);
  const warm=mix(paper,primary,.07), darkWarm=mix(darkPaper,primary,.3);
  const yellow=adjust(accent,'#ffffff',carbon,5);
  return {
    light:{'--brand':primary,'--red':red,'--red-ink':adjust(red,'#000000',warm,5.6),'--warm':warm,
      '--focus':adjust(red,'#000000',paper,6),'--yellow':yellow,'--z0':red},
    dark:{'--red-ink':adjust(mix(primary,'#ffffff',.35),'#ffffff',darkWarm,5.6),'--warm':darkWarm,
      '--focus':yellow,'--z0':adjust(mix(primary,'#ffffff',.3),'#ffffff',darkPaper,5)}
  };
}
export function brandCss(brand) {
  if (!validHex(brand?.primary) || !validHex(brand?.accent)) return '';
  if (brand.primary.toLowerCase()===DEFAULT_BRAND.primary && brand.accent.toLowerCase()===DEFAULT_BRAND.accent) return '';
  const theme=brandTheme(brand.primary.toLowerCase(),brand.accent.toLowerCase());
  const block=vars=>Object.entries(vars).map(([k,v])=>k+':'+v).join(';');
  return `:root{${block(theme.light)}}:root[data-theme=dark]{${block(theme.dark)}}`;
}
