// Endereços antigos continuam a abrir o sítio certo.
export const movedHash = hash => hash.replace(/^#reposicao\/etiquetas$/,'#produtos/etiquetas').replace(/^#reposicao(\/.*)?$/,'#compras').replace(/^#compras\/faltas$/,'#compras');
/** A damaged fragment must never leave the workspace without a page. */
export function parseWorkspaceHash(hash) {
  try {
    const [key,...params]=decodeURIComponent(hash.slice(1)).split('/');
    return {key,params,malformed:false};
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
    return {key:'inicio',params:[],malformed:true};
  }
}
