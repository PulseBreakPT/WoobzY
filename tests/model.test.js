import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  createState, startDay, shift, shiftMonth, calendarDays, validDate, tasksFor, totals, now, setStatus,
  parseBackup, alerts, putRecord, matches, nextTask, dayReport, isDone
} from '../src/model.js';

const date = '2026-12-19';
const tomorrow = shift(date,1);
function setup() {
  const state=createState();
  startDay(state,date);
  return state;
}
function item(id, kind='task') {
  return {id,kind, date,title:'Rever exposição',zone:'Topos',time:'09:45',
    status:0, priority:1,body:'Repor etiquetas',routine:'',closed:''};
}

test('A rotina inicia uma só vez e não dá tarefas por feitas',()=>{
  const state=setup();
  assert.equal(startDay(state,date),false);
  const stats=totals(tasksFor(state,date));
  assert.equal(stats.total,14);
  assert.equal(stats.done,0);
  assert.equal(stats.high,3);
  assert.deepEqual(stats.zones.map(z=>z.total),[4,3,3,2,2]);
  assert.equal(stats.percent,0);
  assert.equal(totals([]).percent,0);
});

test('As horas respeitam o fuso de Faro no verão e no inverno',()=>{
  assert.deepEqual(now(new Date('2026-07-14T23:15:00Z')),{date:'2026-07-15',time:'00:15'});
  assert.deepEqual(now(new Date('2026-12-14T23:15:00Z')),{date:'2026-12-14',time:'23:15'});
  assert.equal(shift('2028-02-28',1),'2028-02-29');
  assert.equal(shift('2026-12-31',1),'2027-01-01');
  assert.equal(validDate('2026-02-29'),false);
});

test('Concluir e reabrir atualiza totais, prioridades e resumo',()=>{
  const state=setup();
  const tasks=tasksFor(state,date);
  setStatus(tasks[0],1,date);
  assert.equal(totals(tasks).high,2);
  assert.equal(totals(tasks).done,1);
  assert.equal(totals(tasks).percent,7);
  assert.equal(totals(tasks).zones[0].done,1);
  const report=dayReport(state,date,tasks);
  assert.match(report,/1 de 14 tarefas concluídas/);
  assert.ok(!report.includes(tasks[0].title));
  setStatus(tasks[0],0,date);
  assert.equal(totals(tasks).done,0);
  assert.equal(tasks[0].closed,'');
});

test('A próxima hora ignora tarefas já feitas, antigas ou sem hora',()=>{
  const tasks=setup().records;
  assert.equal(nextTask(tasks,date,'08:30').time,'08:30');
  setStatus(tasks[0],1,date);
  assert.equal(nextTask(tasks,date,'08:30').time,'08:45');
  assert.equal(nextTask(tasks,date,'23:00'),undefined);
  assert.equal(nextTask([{...item('t'),time:''}],date,'00:00'),undefined);
});

test('Pendentes pontuais transitam, rondas antigas não se acumulam',()=>{
  const state=setup();
  const record=item('pessoal');
  putRecord(state,record,false);
  setStatus(state.records[0],1,date);
  startDay(state,tomorrow);
  assert.equal(tasksFor(state,tomorrow).length,14);
  const day=tasksFor(state,tomorrow,{carry:true});
  assert.equal(day.length,15);
  assert.equal(day[0].id,'pessoal');
  assert.equal(totals(day).done,0);
  setStatus(record,1,tomorrow);
  assert.equal(totals(tasksFor(state,tomorrow,{carry:true})).done,1);
  assert.equal(tasksFor(state,shift(tomorrow,1),{carry:true}).length,0);
  assert.equal(state.records[0].closed,date);
});

test('Editar ou parar uma repetição preserva o histórico e as previsões não criam registos',()=>{
  const state=setup();
  const edited={...state.records[0],title:'Verificar o acesso',time:'08:15'};
  putRecord(state,edited,true);
  const preview=tasksFor(state,tomorrow,{forecast:true});
  assert.equal(preview[0].title,edited.title);
  assert.equal(state.records.length,14);
  startDay(state,tomorrow);
  putRecord(state,{...tasksFor(state,tomorrow)[0],title:'Tarefa única'},false);
  assert.equal(tasksFor(state,date)[0].title,edited.title);
  assert.equal(tasksFor(state,shift(date,2),{forecast:true}).length,13);
});

test('Uma nova tarefa diária tem uma única instância por dia',()=>{
  const state=setup();
  const fresh=item('abc');
  putRecord(state,fresh,true);
  putRecord(state,{...fresh,title:'Repor tinta'},true);
  startDay(state,tomorrow);
  assert.equal(tasksFor(state,tomorrow).length,15);
  assert.equal(new Set(state.records.map(r=>r.id)).size,state.records.length);
});

test('A pesquisa aceita texto sem acentos e filtra observações',()=>{
  assert.ok(matches(item('teste'),'EXPOSICAO'));
  assert.ok(matches(item('teste'),'etiquetas'));
  assert.ok(!matches(item('teste'),'inexistente'));
});

test('Os alertas mostram as ocorrências abertas e as tarefas em atraso',()=>{
  const task=item('t'), issue=item('i','issue'), note=item('n','note');
  const data=[task,issue,note];
  assert.deepEqual(alerts(data,date,'08:00'),[issue]);
  assert.equal(alerts(data,date,'10:00').length,2);
  setStatus(task,1,date);
  setStatus(issue,2,date);
  assert.equal(alerts(data,date,'11:00').length,0);
  assert.ok(isDone(task));
  assert.ok(!isDone(note));
});

test('Registos antigos sobrevivem à importação sem surgirem nos alertas, pesquisa ou resumo',()=>{
  const state=setup();
  const old=[0,1,2].map(n=>{
    const r={...item('old'+n,'order'),priority:0,title:'Referência antiga '+n};
    setStatus(r,n,date);
    return r;
  });
  state.records.push(...old);
  const loaded=parseBackup(JSON.stringify(state));
  assert.deepEqual(loaded.records.slice(-old.length),old);
  assert.deepEqual(alerts(loaded.records,date,'23:30'),alerts(setup().records,date,'23:30'));
  assert.ok(old.every(r=>!matches(r,'antiga')));
  assert.doesNotMatch(dayReport(loaded,date,tasksFor(loaded,date)),/antiga/i);
});

test('Uma cópia válida conserva a rotina, as notas e os estados',()=>{
  const state=setup();
  state.records.push(item('note','note'),item('delivery','order'));
  setStatus(state.records[0],1,date);
  assert.deepEqual(parseBackup(JSON.stringify(state)),state);
});

test('Cópias danificadas são rejeitadas antes de alterar os dados',()=>{
  for (const patch of [{date:'2026-02-31'},{kind:'unknown'},{kind:['note']},{id:'<> '},
    {time:'24:76'},{status:10},{title:' '},{priority:-1},{body:null},{closed:date}]) {
    const state=setup();
    Object.assign(state.records[0],patch);
    assert.throws(()=>parseBackup(JSON.stringify(state)));
  }
  const bad=setup();
  bad.records.push(bad.records[0]);
  assert.throws(()=>parseBackup(JSON.stringify(bad)));
  assert.throws(()=>parseBackup('{"version":2}'));
});

test('Saltar entre meses respeita os anos bissextos e os limites de cada mês',()=>{
  assert.equal(shiftMonth('2027-01-31',1),'2027-02-28');
  assert.equal(shiftMonth('2028-03-31',-1),'2028-02-29');
  assert.equal(shiftMonth('2026-12-19',1),'2027-01-19');
  assert.equal(shiftMonth('2026-01-01',-1),'2025-12-01');
});

test('As semanas do calendário vão de segunda-feira a domingo sem repetir dias',()=>{
  assert.deepEqual(calendarDays(date,false),Array.from({length:7},(_,i)=>'2026-12-'+(14+i)));
  for(const [month,first,last] of [
    ['2027-02-16','2027-02-01','2027-02-28'],
    ['2026-12-19','2026-11-30','2027-01-03'],
    ['2026-03-01','2026-02-23','2026-04-05']
  ]) {
    const days=calendarDays(month,true);
    assert.equal(days[0],first);
    assert.equal(days.at(-1),last);
    assert.equal(days.length%7,0);
    days.forEach((value,i)=>assert.equal(value,shift(first,i)));
  }
});
