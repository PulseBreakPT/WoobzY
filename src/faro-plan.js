import {fold} from './model.js';
import {fixtures} from './faro-data.js';

// Áreas clicáveis na grelha do desenho. São aproximações de zonas de venda,
// sem escala física. Um departamento pode ocupar vários blocos de lineares.
const sections = [
  ['CC', 'Corredor central', [[2,206,804,22]], 'Corredor central'],
  ['Topo', 'Topos', [], 'Topos'],
  ['AR', 'Arrumação e limpeza', [[747,77,59,129],[710,228,96,11]]],
  ['CA', 'Canalização', [[169,296,73,73]]],
  ['WC', 'Casas de banho', [[243,77,145,129],[243,228,121,11]]],
  ['CL', 'Climatização', [[243,393,141,65]]],
  ['CO', 'Coberturas', [[169,369,73,89]]],
  ['MC', 'Construção', [[0,298,85,74]]],
  ['CZ', 'Cozinhas', [[388,77,118,129]]],
  ['D', 'Decoração', [[402,228,186,91],[588,228,99,11]]],
  ['E', 'Eletricidade', [[384,370,79,88]]],
  ['EQ', 'Equipamentos', [[0,209,85,89]]],
  ['F', 'Ferramentas', [[243,294,127,99]]],
  ['IL', 'Iluminação', [[387,228,15,132],[402,319,186,51],[463,370,126,13]]],
  ['IS', 'Isolamentos', [[0,110,85,96]]],
  ['J', 'Jardim', [[706,326,100,51]]],
  ['JL', 'Jardim e lazer', [[806,99,154,141]]],
  ['JV', 'Jardim vegetal', [[806,240,154,218]]],
  ['MD', 'Madeiras', [[0,0,243,110]]],
  ['MJ', 'Madeiras de jardim', [[862,0,98,99]]],
  ['M', 'Motocultura', [[706,239,100,87]]],
  ['CE', 'Pavimentos e materiais de exterior', [[85,110,84,96],[85,228,84,170]]],
  ['P', 'Pet shop', [[706,377,100,81]]],
  ['PS', 'Pet shop e capoeira', [[806,0,56,99]]],
  ['PT', 'Pintura e drogaria', [[605,77,142,129]]],
  ['P/J', 'Portas e janelas', [[169,110,74,96],[169,228,74,68]]],
  ['Q', 'Quinquilharia e ferragens', [[243,239,127,55],[370,228,17,132]]],
  ['R', 'Revestimentos', [[506,77,99,129]]],
  ['SZ', 'Sazonal', [[588,239,118,131]]],
  ['V', 'Vedações', [[0,372,85,86]]]
];

export const PLAN_ZOOM = [1,1.5,2.25,3.25,4.5,6];
export const PLAN_ART = 'assets/faro-loja.svg';
export const PREVIOUS_ART = 'assets/faro-isometrica.svg';

// Mesma projeção do SVG (1500 × 800). As duas coordenadas são frações da imagem.
export function project(x,y) {
  return [(500+x-y)/1500,(90+.46*(x+y))/800];
}

export const PLAN_SECTIONS = sections.map(([id,name,blocks,taskZone])=>{
  const prefixes=id==='JV'?['JV','JE']:[id];
  const points=prefixes.flatMap(prefix=>(fixtures[prefix]||[]).flatMap(([label,...locations])=>
    locations.map(([number,x,y])=>({
      section:id, code:prefix+' '+number, number, x, y, label, position:project(x,y)
    }))
  )).sort((a,b)=>a.number-b.number);
  // A primeira localização de um topo serve apenas de âncora ao abrir o grupo.
  const largest=blocks.reduce((best,block)=>!best || block[2]*block[3]>best[2]*best[3]?block:best,null);
  const [x,y,w,h]=largest||[points[0].x,points[0].y,0,0];
  return {id,name,blocks,points,taskZone,position:project(x+w/2,y+h/2)};
});
const byId=new Map(PLAN_SECTIONS.map(s=>[s.id,s]));
export const planSection=id=>byId.get(id);
const normalize=text=>fold(text).replace(/[^a-z0-9]+/g,' ').trim();
const compact=text=>normalize(text).replaceAll(' ','');
const entries=PLAN_SECTIONS.flatMap(section=>section.points.map(point=>({
  point, code:compact(point.code), text:normalize(point.label+' '+section.name)
})));
export const PLAN_COUNT=entries.length;

export function planResults(query='',sectionId='') {
  const term=normalize(query);
  const group=planSection(sectionId);
  if (!term) return group?.points.length?group.points:PLAN_SECTIONS;
  const tokens=term.split(' ');
  const key=compact(term).replace(/^t(?=\d)/,'topo');
  const exact=entries.find(entry=>entry.code===key);
  if (exact) return [exact.point];
  // Não devolver PT 1 ou PT 40 quando se procura uma referência inexistente.
  if (/^[a-z]+\d+$/.test(key)) return [];
  const prefix=PLAN_SECTIONS.find(section=>compact(section.id)===key);
  if (prefix) return [prefix,...prefix.points];
  if (key==='je') return entries.filter(entry=>entry.code.startsWith(key)).map(entry=>entry.point);
  const matches=text=>tokens.every(token=>text.includes(token));
  const sections=PLAN_SECTIONS.filter(s=>matches(normalize(s.name)));
  const points=entries.filter(entry=>matches(entry.text)||entry.code.startsWith(key));
  return [...sections,...points.map(entry=>entry.point)];
}

export function selection(plan) {
  const section=planSection(plan.section);
  const point=section?.points.find(item=>item.code===plan.code);
  return {section,point,position:point?.position??section?.position};
}

export function selectLocation(plan,sectionId,code='') {
  const section=planSection(sectionId);
  const point=section?.points.find(item=>item.code===code);
  if (!section || (code&&!point)) return false;
  plan.section=section.id;
  plan.code=code;
  if (!point) plan.query='';
  plan.zoom=point?Math.max(3,plan.zoom):section.taskZone?0:2;
  plan.next=point?.position??section.position;
  return true;
}
