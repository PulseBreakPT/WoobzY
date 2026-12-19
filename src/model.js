export const STORE_KEY = 'woobzy.faro.v1';
export const ZONES = ['Corredor central', 'Exterior', 'Caixas', 'Topos', 'Armazém'];
export const PRIORITIES = ['Alta', 'Média', 'Baixa'];
export const STATES = {
  task: ['Pendente', 'Concluída'],
  // As cópias da versão 1.0 podem conter estes registos. Mantêm-se apenas para exportação.
  order: ['A aguardar', 'Pronta', 'Levantada'],
  issue: ['Aberta', 'Em resolução', 'Resolvida'],
  note: ['Nota']
};

// A proposta é editável. Só uma ação explícita pode dar uma tarefa por concluída.
const ROUTINE = [
  ['Verificar saídas de emergência e extintores', 0, '08:30', 0],
  ['Confirmar a abertura das caixas', 2, '08:45', 0],
  ['Rever preços em falta nos topos', 3, '09:00', 0],
  ['Organizar a entrada da loja', 1, '09:15', 1],
  ['Recolher carrinhos e cestos', 1, '09:30', 1],
  ['Desimpedir o corredor central', 0, '10:00', 1],
  ['Conferir as transferências de mercadoria', 4, '10:30', 1],
  ['Completar as exposições dos topos', 3, '11:00', 1],
  ['Verificar se é preciso reforçar as caixas', 2, '12:00', 1],
  ['Arrumar a mercadoria em excesso', 4, '14:30', 2],
  ['Rever a sinalização das campanhas', 0, '15:00', 2],
  ['Repor os consumíveis das caixas', 2, '16:00', 2],
  ['Verificar a limpeza do exterior', 1, '17:00', 2],
  ['Fazer a ronda final do corredor', 0, '18:00', 2]
];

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
export function calendarDays(date, month) {
  const first=month ? date.slice(0,7)+'-01' : date;
  const mondayOffset=(new Date(first+'T12:00Z').getUTCDay()+6)%7;
  const count=month ? Number(shift(shiftMonth(first,1),-1).slice(8)) : 7;
  const length=month ? Math.ceil((mondayOffset+count)/7)*7 : 7;
  return Array.from({length},(_,i)=>shift(first,i-mondayOffset));
}
export function label(date, options = {dateStyle:'full'}) {
  const result = new Date(date + 'T12:00:00Z').toLocaleDateString('pt-PT', {...options, timeZone:'Europe/Lisbon'});
  return result.charAt(0).toUpperCase() + result.slice(1);
}
export function validDate(date) {
  return typeof date === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(date)) && shift(date,0) === date;
}
export function createState(name = '') {
  return {version:1, name, theme:'light', days:[], records:[], routines:
    ROUTINE.map(([title,zone,time,priority],i) =>
      ({id:'r'+i, title, zone:ZONES[zone], time, priority, body:''}))};
}
export const isDone = item => item.kind !== 'note' && item.status === STATES[item.kind].length-1;
export const isActive = item => item.kind !== 'order';
export const open = item => isActive(item) && item.kind !== 'note' && !isDone(item);
export const isLate = (item, date, time) => open(item) && (item.date < date ||
  (item.date === date && item.time && item.time < time));
export const fold = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();

export function planned(state, date) {
  return state.routines.map(r => ({...r, id: date+'_'+r.id, routine:r.id,
    kind:'task', date, status:0, closed:''}));
}
export function startDay(state, date) {
  if (state.days.includes(date)) return false;
  state.records.push(...planned(state, date));
  state.days.push(date);
  return true;
}
export function tasksFor(state,date,{carry=false,forecast=false}={}) {
  const result = state.records.filter(r => r.kind === 'task' &&
    (r.date === date || (carry && r.date < date && !r.routine && (open(r) || r.closed === date))));
  if (forecast && !state.days.includes(date)) result.push(...planned(state,date));
  return result.sort((a,b) => Number(isDone(a))-Number(isDone(b)) ||
    a.date.localeCompare(b.date) || a.priority-b.priority || (a.time||'99').localeCompare(b.time||'99'));
}
export function setStatus(record,status,date) {
  record.status = status;
  record.closed = isDone(record) ? (record.closed || date) : '';
}
export function putRecord(state,record,repeats) {
  const i = state.records.findIndex(r=>r.id===record.id);
  if (record.kind==='task') {
    if (repeats) {
      const id = record.routine || 'r-'+record.id;
      const {title,body,time,priority,zone} = record;
      const template = {id,title,body,time,priority,zone};
      const index = state.routines.findIndex(r=>r.id===id);
      if (index >= 0) state.routines[index] = template;
      else state.routines.push(template);
      record.routine = id;
    } else if (record.routine) {
      state.routines = state.routines.filter(r=>r.id!==record.routine);
      record.routine = '';
    }
  }
  if (i >= 0) state.records[i] = record;
  else state.records.push(record);
}
export function totals(tasks) {
  const done = tasks.filter(isDone).length;
  return {total:tasks.length,done,left:tasks.length-done,
    high:tasks.filter(r=>open(r)&&r.priority===0).length,
    percent: tasks.length ? Math.round(100*done/tasks.length) : 0,
    zones: ZONES.map(zone=>{
      const list = tasks.filter(r=>r.zone===zone);
      return {zone,total:list.length,done:list.filter(isDone).length};
    })};
}
export function nextTask(tasks,date,time) {
  return tasks.filter(r=>open(r)&&r.date===date && r.time && r.time>=time)
    .sort((a,b)=>a.time.localeCompare(b.time))[0];
}
// Intervalos no relógio da loja. Para dias diferentes a interface mostra a data.
export function timeDistance(from,to) {
  const minutes=value=>Number(value.slice(0,2))*60+Number(value.slice(3,5));
  const diff=Math.abs(minutes(to)-minutes(from));
  if(!diff)return 'agora';
  const hours=Math.floor(diff/60),rest=diff%60;
  return [hours?hours+' h':'',rest?rest+' min':''].filter(Boolean).join(' ');
}
export function todayAlerts(records,clock) {
  return alerts(records,clock.date,clock.time).filter(r=>!r.routine||r.date===clock.date);
}
export function alerts(records,date,time) {
  return records.filter(r=>open(r) && r.date<=date &&
    (r.priority===0 || isLate(r,date,time) || r.kind==='issue'))
    .sort((a,b)=>a.date.localeCompare(b.date)||a.priority-b.priority||a.time.localeCompare(b.time));
}
// Pesquisa local: todas as palavras têm de corresponder, independentemente da ordem.
export function matchTerms(query, fields) {
  const tokens=fold(String(query??'')).split(/\s+/).filter(Boolean);
  if(!tokens.length) return true;
  const index=fold(fields.join(' '));
  return tokens.every(token=>index.includes(token));
}
export function matches(r,q) {
  return isActive(r) && matchTerms(q,[r.title,r.body,r.zone,r.date,r.time,STATES[r.kind][r.status]]);
}
export function reportSections(state,date,tasks) {
  return [
    ['Ocorrências em aberto',state.records.filter(r=>r.kind==='issue'&&open(r)&&r.date<=date)],
    ['Pendentes',tasks.filter(open)]
  ];
}

export function dayReport(state,date,tasks) {
  const stats = totals(tasks);
  const lines = ['Bricomarché Faro · '+label(date), stats.done+' de '+stats.total+' tarefas concluídas ('+stats.percent+'%)'];
  for (const z of stats.zones.filter(z=>z.total)) lines.push(z.zone+' · '+z.done+'/'+z.total);
  for (const [heading,list] of reportSections(state,date,tasks)) {
    if (!list.length) continue;
    lines.push('',heading);
    for (const r of list) lines.push('• '+[r.time,r.title,r.zone].filter(Boolean).join(' · '));
  }
  return lines.join('\n');
}

// Validação integral antes de substituir o estado, incluindo relações e limites de texto.
export function parseBackup(text) {
  const data = JSON.parse(text);
  const id = v => typeof v==='string' && /^[a-zA-Z0-9_-]{1,120}$/.test(v);
  const string = (v,max) => typeof v==='string' && v.length<=max;
  const unique = arr => new Set(arr).size===arr.length;
  const valid = r => r && id(r.id) && string(r.title,120) && r.title.trim() &&
    string(r.body,3000) && ZONES.includes(r.zone) && Number.isInteger(r.priority) &&
    PRIORITIES[r.priority] && string(r.time,5) && (!r.time || /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time));
  if (data?.version!==1 || !string(data.name,30) || !['light','dark'].includes(data.theme) ||
    !Array.isArray(data.days) || !data.days.every(validDate) || !unique(data.days) ||
    !Array.isArray(data.routines) || !data.routines.every(r=>valid(r) && r.id.length<=109) || !unique(data.routines.map(r=>r.id)) ||
    !Array.isArray(data.records) || !data.records.every(r=>valid(r) && typeof r.kind==='string' && Object.hasOwn(STATES,r.kind) &&
      Number.isInteger(r.status) && STATES[r.kind][r.status] && validDate(r.date) &&
      (r.routine==='' || (id(r.routine) && r.kind==='task')) &&
      (isDone(r) ? validDate(r.closed) : r.closed==='')) || !unique(data.records.map(r=>r.id))) {
    throw new Error('Cópia inválida ou de outra versão.');
  }
  return data;
}
