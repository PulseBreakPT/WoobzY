// Only the opt-in demo uses this transport. Each response commits a sealed
// snapshot for this browser. The matching HttpOnly cookie never enters JS.
import {ApiError} from './api.js';

const key = 'cais.demo.v1';
let tail = Promise.resolve();
let stopped = false;

function serialized(job) {
  if (navigator.locks) return navigator.locks.request(key, job);
  const next = tail.then(job, job);
  tail = next.catch(() => {});
  return next;
}

export function resetDemo() {
  stopped = true;
  return serialized(() => {
    localStorage.removeItem(key);
    location.replace('/');
  });
}

function read() {
  try { return localStorage.getItem(key); }
  catch { throw new ApiError(0, 'Ative o armazenamento do navegador para abrir a demonstração.'); }
}

export function demoRequest(path, {method = 'GET', body, form} = {}) {
  return serialized(async () => {
    if (stopped) throw new ApiError(0, 'A demonstração foi encerrada.');
    if (form) throw new ApiError(400, 'Os anexos estão desativados na demonstração.');
    const state = read();
    let response;
    try {
      response = await fetch('/api/demo', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: {'Content-Type':'application/json', 'X-Cais-Demo':'1'},
        body: JSON.stringify({state, method, path, body}),
      });
    } catch {
      throw new ApiError(0, 'Sem ligação ao Cais. Volte a tentar.');
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) {
      const detail = result?.detail;
      throw new ApiError(response.status, typeof detail === 'string' ? detail : 'Não foi possível concluir a operação.');
    }
    const headers = new Headers();
    if (result.type) headers.set('Content-Type', result.type);
    if (result.disposition) headers.set('Content-Disposition', result.disposition);
    const bytes = Uint8Array.from(atob(result.content), c => c.charCodeAt(0));
    const reply = new Response(result.status === 204 ? null : bytes, {status: result.status, headers});
    if (result.state) {
      if (state !== read()) throw new ApiError(409, 'Outra janela alterou os dados. Atualize a página.');
      try { localStorage.setItem(key, result.state); }
      catch { throw new ApiError(0, 'O navegador não conseguiu guardar a demonstração. Verifique o espaço disponível.'); }
    }
    return reply;
  });
}
