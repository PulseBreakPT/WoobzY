import { useEffect } from "react";
import DockScene from "./DockScene.jsx";
import { bootClose } from "../boot.js";

const Icon = ({ name, size = 20 }) => (
  <svg className="icon" aria-hidden="true" width={size} height={size}><use href={`#i-${name}`} /></svg>
);

// Página de acesso: o cartão do Clerk fica centrado e o painel da marca só aparece em ecrãs largos.
export default function AuthLayout({ children }) {
  useEffect(() => { bootClose(); document.title = "Entrar · Cais"; }, []);
  return (
    <div className="auth" data-testid="auth-page">
      <aside className="auth-brand" aria-label="Sobre o Cais">
        <p className="auth-logo"><img src="/assets/icone.svg" width="52" height="52" alt="" /><span><img className="wordmark" src="/assets/nome-claro.svg" width="78" height="33" alt="Cais" /><span className="auth-wordmark-caption">Gestão de encomendas</span></span></p>
        <div className="auth-message">
          <p className="auth-statement">Do primeiro pedido <b>à última entrega.</b></p>
          <p>Prazos, artigos, pagamentos e equipa na mesma ficha, para decidir depressa o que sai a seguir.</p>
        </div>
        <DockScene />
      </aside>
      <main className="auth-form" id="main" tabIndex={-1}>
        <p className="auth-logo compact"><img src="/assets/icone.svg" width="36" height="36" alt="" /><span>Cais</span></p>
        {children}
        <p className="auth-access-note"><Icon name="Lock" size={14} />Acesso seguro ao seu espaço de trabalho</p>
      </main>
    </div>
  );
}
