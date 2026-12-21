import { useEffect } from "react";

const Icon = ({ name, size = 20 }) => (
  <svg className="icon" aria-hidden="true" width={size} height={size}><use href={`#i-${name}`} /></svg>
);
const points = [["Package", "Cada encomenda."], ["Users", "Toda a equipa."], ["CircleCheck", "Tudo alinhado."]];

// Página de acesso: o cartão do Clerk fica centrado e o painel da marca só aparece em ecrãs largos.
export default function AuthLayout({ children }) {
  useEffect(() => { document.getElementById("boot")?.remove(); document.title = "Entrar · Cais"; }, []);
  return (
    <div className="auth" data-testid="auth-page">
      <img className="auth-scene" src="https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=1920&q=85" alt="" fetchPriority="high" />
      <aside className="auth-brand" aria-label="Sobre o Cais">
        <p className="auth-logo"><img src="/assets/icone.svg" width="44" height="44" alt="" /><span>Cais<span className="auth-wordmark-caption">GESTÃO DE ENCOMENDAS</span></span></p>
        <div className="auth-message"><span className="auth-eyebrow">MENOS RUÍDO. MAIS CONTROLO.</span><p className="auth-statement">Gestão de encomendas<br /><b>num só lugar.</b></p><p>Do primeiro pedido à última entrega,<br />a sua operação encontra aqui o seu lugar.</p></div>
        <ul className="auth-points">{points.map(([icon, title]) => <li key={title}><Icon name={icon} size={18} /><strong>{title}</strong></li>)}</ul>
        <p className="auth-note"><Icon name="Shield" size={15} />Um espaço privado. Uma equipa ligada.</p>
      </aside>
      <main className="auth-form" id="main" tabIndex={-1}>
        <p className="auth-logo compact"><img src="/assets/icone.svg" width="36" height="36" alt="" /><span>Cais</span></p>
        {children}
        <p className="auth-access-note"><Icon name="Lock" size={14} />Acesso seguro ao seu espaço de trabalho</p>
      </main>
    </div>
  );
}
