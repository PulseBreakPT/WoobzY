import {BACKEND_URL} from './backend-url.js';
// Todos os pedidos passam por aqui: juntam o token da sessão e traduzem os erros do servidor.
const BASE = BACKEND_URL + '/api';
let bridge;
export const setBridge = value => { bridge = value; };

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function message(status, data) {
  const detail = data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) return 'Reveja os campos do formulário e tente novamente.';
  if (status === 401) return 'A sessão terminou. Inicie sessão novamente.';
  if (status === 413) return 'O ficheiro é demasiado grande.';
  return 'Não foi possível concluir a ação. Tente novamente.';
}
async function request(path, {method='GET', body, form}={}) {
  if (bridge.demoRequest) return bridge.demoRequest(path, {method, body, form});
  let token;
  try { token = await bridge.getToken(); }
  catch (error) { if (navigator.onLine === false) throw new ApiError(0, 'Sem ligação ao servidor. Verifique a internet e tente novamente.'); throw error; }
  const headers = {Authorization: 'Bearer ' + token};
  if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(BASE + path, {method, headers, body: form || (body ? JSON.stringify(body) : undefined)});
  } catch {
    throw new ApiError(0, 'Sem ligação ao servidor. Verifique a internet e tente novamente.');
  }
  if (!response.ok) throw new ApiError(response.status, message(response.status, await response.json().catch(()=>null)));
  return response;
}
export async function api(path, options) {
  const response = await request(path, options);
  return response.status === 204 ? null : response.json();
}
export const blob = async path => (await request(path)).blob();
export function saveBlob(data, filename) {
  const url = URL.createObjectURL(data);
  const link = document.createElement('a');
  link.href = url; link.download = filename; link.click();
  setTimeout(()=>URL.revokeObjectURL(url), 2000);
}
export async function download(path, fallback) {
  const response = await request(path);
  const header = response.headers.get('Content-Disposition') || '';
  const name = /filename\*=UTF-8''([^;]+)/.exec(header)?.[1] || /filename="([^"]+)"/.exec(header)?.[1];
  saveBlob(await response.blob(), name ? decodeURIComponent(name) : fallback);
}
export const query = params => {
  const search = new URLSearchParams(Object.entries(params).filter(([,value])=>value!==''&&value!=null));
  return search.size ? '?' + search : '';
};
