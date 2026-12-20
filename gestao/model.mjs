const tz='Europe/Lisbon';
export const stageNames={new:'Registada', ordered:'Encomendada', partial:'Receção parcial', ready:'Pronta para entrega', delivering:'Entrega parcial', done:'Concluída', cancelled:'Cancelada'};
export const modes={pickup:'Levantamento',delivery:'Entrega'};
export const dateKey=(date=new Date())=>new Intl.DateTimeFormat('sv-SE',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
export function plusDays(day,n){
  const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);
}
const validDay=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&plusDays(s,0)===s;
const integer=(n,max=1_000_000)=>Number.isInteger(n)&&n>=0&&n<=max;
const required=(v,len,msg)=>{const s=String(v??'').trim();if(!s||s.length>len)throw Error(msg);return s;};
const optional=(v,len)=>String(v??'').trim().slice(0,len);
const fold=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
export function cents(value){
  const s=String(value??'').trim().replace(',','.');
  if(!s)return 0;
  if(!/^\d{1,7}(?:\.\d{1,2})?$/.test(s))throw Error('Indica um montante em euros com até duas casas decimais.');
  const [whole,fraction='']=s.split('.');
  return Number(whole)*100+Number(fraction.padEnd(2,'0'));
}
export function count(order){
  return order.lines.reduce((a,l)=>({qty:a.qty+l.qty,received:a.received+l.received,delivered:a.delivered+l.delivered,total:a.total+l.qty*l.price}),{qty:0,received:0,delivered:0,total:0});
}
export function stage(order){
  if(order.cancelled)return 'cancelled';
  const n=count(order);
  if(n.delivered===n.qty)return 'done';
  if(n.delivered>0)return 'delivering';
  if(n.received===n.qty)return 'ready';
  if(n.received>0)return 'partial';
  return order.ordered?'ordered':'new';
}
export const isActive=order=>!['done','cancelled'].includes(stage(order));
export const isLate=(order,day)=>isActive(order)&&order.due<day;
const event=(text,at)=>({text,at});
const stamp=()=>new Date().toISOString();
export function createOrder(raw,id,at=stamp()){
  if(!validDay(raw.due))throw Error('Indica um prazo válido.');
  if(!Object.hasOwn(modes,raw.mode))throw Error('Escolhe entrega ou levantamento.');
  if(!Array.isArray(raw.lines)||raw.lines.length<1||raw.lines.length>30)throw Error('Adiciona entre 1 e 30 artigos.');
  const seen=new Set();
  const lines=raw.lines.map(({sku,title,qty,price},i)=>{
    sku=required(sku,32,'Indica a referência do artigo.');title=required(title,100,'Indica a descrição do artigo.');
    const key=fold(sku);if(seen.has(key))throw Error('A referência '+sku+' está repetida. Junta as quantidades numa linha.');seen.add(key);
    if(!integer(qty,9999)||qty===0||!integer(price,999999999))throw Error('Confirma a quantidade e o preço de cada artigo.');
    return {id:String(i+1),sku,title,qty,price,received:0,delivered:0};
  });
  const result={id,client:required(raw.client,100,'Indica o cliente de teste.'),owner:required(raw.owner,80,'Indica um responsável.'),supplier:optional(raw.supplier,80),mode:raw.mode,due:raw.due,next:required(raw.next,160,'Indica a próxima ação.'),notes:optional(raw.notes,500),lines,ordered:false,cancelled:false,paid:0,history:[event('Encomenda registada.',at)]};
  return result;
}
export function activity(order,action,payload={},at=stamp()){
  const draft=structuredClone(order);
  if(order.cancelled)throw Error('A encomenda foi cancelada.');
  if(!isActive(order)&&action!=='pay')throw Error('A encomenda já foi concluída.');
  let message='';
  if(action==='order'){
    if(order.ordered)throw Error('A encomenda já foi enviada.');
    draft.ordered=true;message='Pedido marcado como enviado.';
  }else if(action==='receive'||action==='deliver'){
    const line=draft.lines.find(l=>l.id===payload.line);
    if(!line||!integer(payload.qty)||payload.qty===0)throw Error('Escolhe um artigo e uma quantidade válida.');
    const max=action==='receive'?line.qty-line.received:line.received-line.delivered;
    if(payload.qty>max)throw Error(action==='receive'?'Só faltam receber '+max+' unidades.':'Só há '+max+' unidades disponíveis para entregar.');
    if(action==='receive'){line.received+=payload.qty;draft.ordered=true;}
    else line.delivered+=payload.qty;
    message=(action==='receive'?'Receção':'Entrega')+' de '+payload.qty+' un. · '+line.sku;
  }else if(action==='pay'){
    if(!integer(payload.value,999999999)||payload.value===0||draft.paid+payload.value>count(draft).total)throw Error('O pagamento deve ser positivo e não pode exceder o saldo.');
    draft.paid+=payload.value;message='Pagamento de '+money(payload.value)+' registado.';
  }else if(action==='follow'){
    if(!validDay(payload.due))throw Error('Indica um prazo válido.');
    draft.owner=required(payload.owner,80,'Indica um responsável.');draft.next=required(payload.next,160,'Indica a próxima ação.');draft.due=payload.due;
    message='Responsável, prazo e próxima ação atualizados.';
  }else if(action==='cancel'){
    const n=count(draft);if(n.received||n.delivered||draft.paid)throw Error('Esta demonstração só cancela encomendas sem movimentos ou pagamentos.');
    const reason=required(payload.reason,160,'Indica o motivo do cancelamento.');draft.cancelled=true;
    message='Encomenda cancelada · '+reason;
  }else throw Error('Ação inválida.');
  draft.history.push(event(message,at));return draft;
}
export const money=n=>new Intl.NumberFormat('pt-PT',{style:'currency',currency:'EUR'}).format(n/100);
export function filterOrders(orders,{q='',status='all',mode='all'}={},day=dateKey()){
  const words=fold(q).split(/\s+/).filter(Boolean);
  return orders.filter(o=>{
    const term=fold([o.id,o.client,o.owner,o.supplier,o.next,...o.lines.flatMap(l=>[l.sku,l.title])].join(' '));
    return words.every(w=>term.includes(w))&&(mode==='all'||o.mode===mode)&&(
      status==='all'||(status==='late'?isLate(o,day):status==='active'?isActive(o):stage(o)===status));
  }).sort((a,b)=>Number(isLate(b,day))-Number(isLate(a,day))||a.due.localeCompare(b.due)||b.id.localeCompare(a.id));
}
export function dashboard(orders,day){
  return orders.reduce((a,o)=>{const c=count(o),s=stage(o);
    if(isActive(o)){a.busy++;if(o.due===day)a.today++;if(isLate(o,day))a.late++;}
    if(s==='ready')a.ready++;if(!o.cancelled)a.balance+=c.total-o.paid;
    return a;
  },{busy:0,today:0,late:0,ready:0,balance:0});
}
export const workspaces={
  distribution:{title:'Distribuição',company:'Empresa Aurora · Exemplo',owners:['Rita','Miguel','Leonor'],clients:['Loja Alfa','Armazém Beta','Distribuidor Delta','Ponto Norte','Oficina Horizonte','Loja Central'],products:['Caixas de arrumação','Conjuntos de fixação','Embalagem reforçada','Kits de reposição','Material de proteção','Consumíveis de oficina']},
  services:{title:'Serviços',company:'Empresa Nascente · Exemplo',owners:['Inês','David','Joana'],clients:['Ateliê A','Estúdio B','Projeto Delta','Equipa Norte','Escritório Horizonte','Ponto Central'],products:['Kit de instalação','Cabos de substituição','Material de manutenção','Conjunto de suporte','Painéis técnicos','Acessórios de montagem']}
};
export function seed(company,day=dateKey()){
 const w=workspaces[company];const at=day+'T08:00:00Z';const next=['Confirmar a data com o fornecedor','Separar as unidades já recebidas','Confirmar janela de entrega','Aguardar expedição','Validar o artigo solicitado','Confirmar entrega com a equipa'];
 return w.clients.map((client,i)=>{
  let o=createOrder({client,owner:w.owners[i%3],supplier:'Fornecedor de exemplo '+(i%2+1),mode:i%2?'pickup':'delivery',due:plusDays(day,[-2,-1,0,1,2,3][i]),next:next[i],lines:[{sku:'REF-'+(301+i),title:w.products[i],qty:[24,12,8,16,6,9][i],price:[2490,1890,3900,1140,2590,1750][i]}]},'ENC-'+String(241+i),at);
  if(i<4||i===5)o=activity(o,'order',{},at);
  if(i===1||i===2||i===5)o=activity(o,'receive',{line:'1',qty:[0,5,8,0,0,9][i]},at);
  if(i===5)o=activity(o,'deliver',{line:'1',qty:9},at);
  if(i===1)o=activity(o,'pay',{value:5000},at);
  return o;
 });
}
