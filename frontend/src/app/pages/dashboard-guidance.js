import {button, html, icon} from '../ui.js';

const countText = (n, singular, plural) => `${n} ${n === 1 ? singular : plural}`;
function filterButton(label, filter, value, id) {
  return `<button type="button" class="btn secondary" data-act="dashboard-filter" data-filter="${filter}" data-value="${value}" data-testid="guidance-${id}">${label}${icon('ArrowUpRight',18)}</button>`;
}
export function guidance(app, data) {
  const {counts} = data;
  let tone = 'green', symbol = 'CircleCheck', title = 'Os prazos estão em dia.', description = 'Não há encomendas atrasadas nem entregas previstas para hoje. Pode preparar os próximos pedidos.', action = filterButton('Ver próximas entregas','period','week','week');
  if (!counts.total) {
    tone = 'neutral'; symbol = 'Package'; title = 'Tudo pronto para a primeira encomenda.';
    description = 'Comece com um título, escolha a prioridade e indique a data de entrega. Os indicadores serão atualizados com os seus registos.';
    action = app.can('order:create') ? button('order-new','Criar primeira encomenda','Plus','primary','first-order') : '';
  } else if (counts.late) {
    tone = 'red'; symbol = 'TriangleAlert'; title = `${countText(counts.late,'encomenda precisa','encomendas precisam')} de atenção.`;
    description = 'O prazo de entrega já passou. Confirme a situação, combine o próximo passo e atualize a encomenda.';
    action = filterButton('Ver encomendas em atraso','period','late','late');
  } else if (counts.today) {
    tone = 'amber'; symbol = 'CalendarDays'; title = `${countText(counts.today,'entrega prevista','entregas previstas')} para hoje.`;
    description = 'Confirme se está tudo preparado e mantenha o estado de cada encomenda atualizado.';
    action = filterButton('Preparar entregas de hoje','period','today','today');
  } else if (!counts.open) {
    title = 'Não há encomendas em aberto.'; description = 'Os pedidos registados já estão em estados finais. Pode consultar o histórico ou criar uma nova encomenda.';
    action = filterButton('Consultar histórico','period','closed','closed');
  }
  const tasks = [];
  if (counts.unassigned) tasks.push(`<div class="guidance-task" data-testid="guidance-unassigned-count">${icon('UserRound',20)}<span><strong>${countText(counts.unassigned,'encomenda sem responsável','encomendas sem responsável')}</strong><small>Defina quem acompanha cada pedido.</small></span>${filterButton('Consultar','unassigned','none','unassigned')}</div>`);
  if (counts.no_due) tasks.push(`<div class="guidance-task" data-testid="guidance-no-due-count">${icon('CalendarDays',20)}<span><strong>${countText(counts.no_due,'encomenda sem prazo','encomendas sem prazo')}</strong><small>Uma data de entrega ajuda a evitar esquecimentos.</small></span>${filterButton('Consultar','period','no_due','no-due')}</div>`);
  const risks = (data.risk_orders || []).filter(r => r.reason !== 'Prazo ultrapassado');
  if (risks.length) tasks.push(...risks.map(r=>`<div class="guidance-task">${icon('TriangleAlert',20)}<span><strong>${html(r.number)} · ${html(r.title)}</strong><small>${html(r.action)}</small></span><button type="button" class="btn secondary" data-act="go" data-value="encomendas/${html(r.id)}">Consultar</button></div>`));
  return `<section class="daily-guidance ${tone}" aria-labelledby="guidance-title" data-testid="daily-guidance"><div class="guidance-main"><span class="guidance-symbol">${icon(symbol,26)}</span><div class="guidance-copy"><span class="eyebrow">POR ONDE COMEÇAR</span><h2 id="guidance-title" data-testid="guidance-title">${html(title)}</h2><p>${html(description)}</p></div>${action}</div>${tasks.length ? `<div class="guidance-tasks">${tasks.join('')}</div>` : ''}</section>`;
}