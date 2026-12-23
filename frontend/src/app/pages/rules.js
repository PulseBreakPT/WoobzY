// Regras comerciais e de operação da empresa.
import {api} from '../api.js';
import {select} from '../ui.js';
import {checkbox, form} from './shared.js';
import {cents, decimal, moneyField, note, numberField, readRepeat, repeat} from './kit.js';

export function rulesSection(app) {
  const r = app.session.tenant.business_rules || {}, limits = r.limits || {};
  const role = (key, title) => { const l = limits[key] || {}; return `<fieldset><legend>${title}</legend><div class="form-grid">${numberField(`${key}_discount`,'Desconto até (%)',l.discount_pct,'placeholder="Sem limite"').replace('placeholder="0,00" ','')}${moneyField(`${key}_refund`,'Reembolso até (€)',l.refund_cents)}${moneyField(`${key}_cancel`,'Cancelamento até (€)',l.cancel_cents)}</div></fieldset>`; };
  return `<section class="page-section"><h2>Regras comerciais</h2>${form('rules-save',`
    <fieldset><legend>Preços e sinal</legend><div class="form-grid">${select('default_vat','IVA habitual',[['23','23%'],['13','13%'],['6','6%'],['0','Isento']],r.default_vat ?? 23)}${numberField('min_margin','Margem mínima (%)',r.min_margin_pct)}${numberField('cost_alert','Avisar se o custo subir mais de (%)',r.cost_alert_pct ?? 10)}${moneyField('deposit_over','Exigir sinal acima de (€)',r.deposit_over_cents)}${numberField('deposit_pct','Percentagem do sinal',r.deposit_pct ?? 30)}${numberField('credit_warning','Avisar perto do crédito (%)',r.credit_warning_pct ?? 80)}</div></fieldset>
    ${role('member','Limites dos colaboradores')}${role('manager','Limites dos gestores')}
    <p class="field-help">Em branco é sem limite. Acima do desconto ou da margem, a encomenda fica à espera de aprovação. Os administradores não têm limites.</p>
    <fieldset><legend>Entregas e levantamentos</legend><div class="form-grid">${numberField('max_attempts','Tentativas antes de decisão do gestor',r.max_attempts ?? 3)}${numberField('max_stops','Paragens por pessoa e dia',r.max_stops ?? 20)}${numberField('hold_days','Dias de guarda no balcão',r.hold_days ?? 15)}${numberField('slot_capacity','Levantamentos por hora (0 = sem limite)',r.pickup_slot_capacity ?? 0)}</div>${checkbox('pickup_payment','Só entregar ao balcão com tudo pago',r.pickup_requires_payment)}</fieldset>
    ${repeat('zones','Zonas e portes',[{key:'name',label:'Zona',max:40},{key:'match',label:'Códigos postais ou localidades',max:400,placeholder:'1000, 1100, Lisboa'},{key:'fee_cents',label:'Portes (€)',type:'money'},{key:'free_over_cents',label:'Grátis acima de (€)',type:'money'}],(r.zones || []).map(z => ({...z,match:z.match.join(', '),free_over_cents:z.free_over_cents ?? ''})),{add:'Adicionar zona',limit:50,help:'A zona é reconhecida pela morada: início do código postal ou nome da localidade.'})}
    <fieldset><legend>Pontos de fidelização</legend>${checkbox('loyalty','Dar pontos por cada compra paga e concluída',r.loyalty)}<div class="form-grid">${numberField('points_per_euro','Pontos por euro',r.points_per_euro ?? 1)}${numberField('point_value','Valor de 100 pontos (€)',(r.point_value_cents ?? 2))}${numberField('points_minimum','Mínimo para trocar',r.points_minimum ?? 100)}</div></fieldset>
    <fieldset><legend>Pós-venda e reposição</legend><div class="form-grid">${numberField('warranty_months','Garantia habitual (meses)',r.warranty_months ?? 36)}${numberField('case_days','Dias para resolver uma reclamação',r.case_days ?? 15)}</div>${checkbox('auto_replenish','Preparar todos os dias o rascunho de compra do que está a acabar',r.auto_replenish)}</fieldset>
    <fieldset><legend>Avisos aos clientes</legend>${checkbox('messages','Preparar avisos de confirmação, atraso, pronto e entregue',r.messages !== false)}${checkbox('auto_send','Enviar os emails automaticamente',r.auto_send)}</fieldset>${note('blue','O envio automático precisa de um servidor de email','Sem ele, os avisos ficam prontos em Entregas → Avisos e abrem no seu email ou SMS com um toque.')}`)}</section>`;
}
const whole = (value, label) => { const n = decimal(value,label); if (n !== null && !Number.isInteger(n)) throw new Error(`${label}: indique um número inteiro.`); return n; };
export const ruleForms = {
  async 'rules-save'(app,el,data) {
    const role = key => ({discount_pct:decimal(data[`${key}_discount`],'Desconto'),refund_cents:cents(data[`${key}_refund`],'Reembolso'),cancel_cents:cents(data[`${key}_cancel`],'Cancelamento')});
    const zones = readRepeat(el,'zones',data).filter(z => z.name || z.match).map(z => ({name:z.name,match:z.match.split(',').map(x => x.trim()).filter(Boolean),fee_cents:z.fee_cents || 0,free_over_cents:z.free_over_cents}));
    if (zones.some(z => !z.name || !z.match.length)) throw new Error('Cada zona precisa de nome e de códigos postais ou localidades.');
    await api('/workspace/business-rules',{method:'PUT',body:{default_vat:Number(data.default_vat),min_margin_pct:decimal(data.min_margin,'Margem mínima'),cost_alert_pct:whole(data.cost_alert,'Subida de custo'),deposit_over_cents:cents(data.deposit_over,'Sinal'),deposit_pct:whole(data.deposit_pct,'Percentagem do sinal'),credit_warning_pct:whole(data.credit_warning,'Aviso de crédito'),
      limits:{member:role('member'),manager:role('manager')},max_attempts:whole(data.max_attempts,'Tentativas'),max_stops:whole(data.max_stops,'Paragens'),hold_days:whole(data.hold_days,'Dias de guarda'),pickup_slot_capacity:whole(data.slot_capacity,'Levantamentos por hora'),pickup_requires_payment:data.pickup_payment === 'on',zones,loyalty:data.loyalty === 'on',points_per_euro:decimal(data.points_per_euro,'Pontos por euro'),point_value_cents:decimal(data.point_value,'Valor dos pontos'),points_minimum:whole(data.points_minimum,'Mínimo para trocar'),warranty_months:whole(data.warranty_months,'Garantia'),case_days:whole(data.case_days,'Dias para resolver'),auto_replenish:data.auto_replenish === 'on',messages:data.messages === 'on',auto_send:data.auto_send === 'on'}});
    await app.refreshSession(); app.render(); app.toast('Regras guardadas.');
  }
};
