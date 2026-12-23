// O mesmo cálculo do servidor (backend/pricing.py): o cliente paga o preço mais baixo que se aplica.
export function priceFor(product, qty, today) {
  const round = value => Math.round((Number(value) || 0) * 100) / 100;
  const base = round(product?.price), found = {price:base,base,reason:'',label:''};
  const lower = (price, reason, label) => { if (Number(price) < found.price) Object.assign(found,{price:round(price),reason,label}); };
  for (const tier of product?.price_tiers || []) if (Number(qty) >= tier.min_qty) lower(tier.price,'tier',`Preço para ${String(tier.min_qty).replace('.',',')} ou mais`);
  for (const promo of product?.promotions || []) if ((!promo.from || promo.from <= today) && (!promo.to || today <= promo.to)) lower(promo.price,'promotion',promo.name || 'Promoção');
  return found;
}
