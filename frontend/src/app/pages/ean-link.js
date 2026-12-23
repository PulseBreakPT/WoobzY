// Um EAN pode pertencer a mais do que um artigo, e um artigo pode ter vários. Aqui escolhe-se a quem associar o código lido.
import {api, query} from '../api.js';
import {money} from '../model.js';
import {html, icon} from '../ui.js';
import {codesOf, searchProducts} from './order-item-table.js';

export const productFacts = product => [product.sku,product.variant,money(product.price || 0)].filter(Boolean).join(' · ');

// Abre por cima do ecrã atual e devolve o artigo já com o novo código, ou null se a pessoa desistir.
export function linkCode({code, products}) {
  return new Promise(resolve => {
    const box = document.createElement('dialog');
    box.className = 'link-dialog'; box.dataset.testid = 'ean-link';
    box.setAttribute('aria-labelledby','link-title');
    box.innerHTML = `<header><div><h2 id="link-title">Associar EAN a um artigo</h2><p>O artigo escolhido passa a ser reconhecido também por <b>${html(code)}</b>. O EAN que já tinha mantém-se.</p></div>
        <button type="button" class="icon-btn" data-cancel aria-label="Fechar">${icon('X')}</button></header>
      <label class="link-search">${icon('Search',20)}<span class="sr-only">Procurar artigo</span><input type="search" autocomplete="off" maxlength="120" placeholder="Designação, referência ou EAN" data-testid="ean-link-search"></label>
      <div class="link-results" role="group" aria-label="Artigos"></div><p class="form-error" role="alert"></p>`;
    document.body.append(box);
    const input = box.querySelector('input'), list = box.querySelector('.link-results'), error = box.querySelector('.form-error');
    let shown = [], waiting, busy = false;
    const finish = product => { clearTimeout(waiting); window.removeEventListener('popstate',leave); if (box.open) box.close(); box.remove(); resolve(product); };
    const leave = () => finish(null);
    const paint = items => {
      shown = items.filter(p => !codesOf(p).includes(code));
      list.innerHTML = shown.map((p,index) => `<button type="button" data-index="${index}" data-testid="ean-link-${index}"><span><strong>${html(p.name)}</strong><small>${html([p.ean13,p.sku].filter(Boolean).join(' · '))}</small></span><b>${money(p.price || 0)}</b></button>`).join('') ||
        `<p>${input.value.trim() ? 'Nenhum artigo encontrado.' : 'Escreva para procurar o artigo.'}</p>`;
    };
    const search = () => {
      const text = input.value.trim(), first = text ? searchProducts(products,text,8) : products.slice(0,8);
      paint(first); clearTimeout(waiting);
      if (text.length > 1 && products.length >= 500) waiting = setTimeout(async () => {
        try { const {items} = await api('/products' + query({q:text,limit:8})); if (input.value.trim() === text) paint(items); } catch { /* fica o que já está à vista */ }
      },220);
    };
    list.onclick = async event => {
      const product = shown[event.target.closest('[data-index]')?.dataset.index];
      if (!product || busy) return;
      busy = true; error.textContent = '';
      try { finish(await api(`/products/${encodeURIComponent(product.id)}/codes`,{method:'POST',body:{code}})); }
      catch (problem) { error.textContent = problem.message; }
      finally { busy = false; }
    };
    input.oninput = search;
    box.querySelector('[data-cancel]').onclick = leave;
    box.addEventListener('cancel',event => { event.preventDefault(); leave(); });
    window.addEventListener('popstate',leave);
    search(); box.showModal(); input.focus();
  });
}
