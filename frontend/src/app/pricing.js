// O mesmo cálculo do servidor (backend/pricing.py): o cliente paga o preço mais baixo que se aplica.
export function dealFor(customer, groups) {
  const group = (groups || []).find(g => g.id === customer?.price_group), table = rows => Object.fromEntries((rows || []).map(r => [r.product_id,r.price]));
  return customer?.prices?.length || group ? {own:table(customer.prices),group:table(group?.prices),pct:Number(group?.discount_pct) || 0,name:group?.name || ''} : null;
}
export function priceFor(product, qty, today, deal = null) {
  const round = value => Math.round((Number(value) || 0) * 100) / 100;
  const base = round(product?.price), found = {price:base,base,reason:'',label:''};
  const lower = (price, reason, label) => { if (Number(price) < found.price) Object.assign(found,{price:round(price),reason,label}); };
  for (const tier of product?.price_tiers || []) if (Number(qty) >= tier.min_qty) lower(tier.price,'tier',`Preço para ${String(tier.min_qty).replace('.',',')} ou mais`);
  for (const promo of product?.promotions || []) if ((!promo.from || promo.from <= today) && (!promo.to || today <= promo.to)) lower(promo.price,'promotion',promo.name || 'Promoção');
  if (deal) {
    const shared = deal.group[product?.id] ?? (deal.pct ? round(base * (100 - deal.pct) / 100 + 1e-9) : null), own = deal.own[product?.id];
    if (shared !== null) lower(shared,'group',`Preço ${deal.name}`);
    if (own !== undefined) lower(own,'customer','Preço deste cliente');
  }
  return found;
}
