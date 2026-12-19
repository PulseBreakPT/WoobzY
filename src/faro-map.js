// Posicionamento ilustrativo por departamento, não uma planta técnica.
// Só são mostradas áreas de atendimento ao público, sem medidas nem acessos técnicos.
export const FARO_DEPARTMENTS = Object.freeze([
  {id:'madeiras', name:'Madeiras e construção', x:13, y:28, detail:'Madeiras e materiais de construção do lado esquerdo.'},
  {id:'ceramica', name:'Pavimentos cerâmicos', x:30, y:31, detail:'Pavimentos, entre Madeiras e as exposições de Cozinha e Casa de banho.'},
  {id:'casa', name:'Cozinhas e casa de banho', x:45, y:31, detail:'Zona de exposições a meio da metade superior.'},
  {id:'pintura', name:'Pintura e drogaria', x:71, y:29, detail:'Lineares de pintura e drogaria no lado direito do salão principal.'},
  {id:'pet', name:'Pet shop', x:90, y:23, detail:'Artigos de animais no extremo direito, junto da zona de jardim.'},
  {id:'corredor', name:'Corredor central', x:53, y:48, detail:'Eixo entre as duas filas de departamentos.', taskZone:'Corredor central'},
  {id:'canalizacao', name:'Canalização e climatização', x:28, y:71, detail:'Canalização e climatização na metade inferior, à esquerda das ferramentas.'},
  {id:'ferramentas', name:'Ferramentas', x:47, y:65, detail:'Ferramentas abaixo do corredor central.'},
  {id:'iluminacao', name:'Eletricidade e iluminação', x:53, y:83, detail:'Iluminação e material elétrico na zona inferior central.'},
  {id:'sazonal', name:'Sazonal', x:66, y:66, detail:'Expositores sazonais entre Ferramentas e Jardim.'},
  {id:'jardim', name:'Jardim', x:90, y:77, detail:'Plantas e artigos de jardim no lado direito.'}
]);
export const FARO_ZOOM = Object.freeze([1,1.35,1.75,2.25]);
export const faroDepartment = id => FARO_DEPARTMENTS.find(area=>area.id===id);
export function faroTasks(area,zones) {
  return area?.taskZone ? zones.find(({zone})=>zone===area.taskZone) : undefined;
}
