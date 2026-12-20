import { useEffect } from "react";

const Icon = ({ name, size = 20 }) => (
  <svg className="icon" aria-hidden="true" width={size} height={size}><use href={`#i-${name}`} /></svg>
);
const points = [
  ["Package", "Encomendas com prazos à vista", "Estados, prioridades e responsáveis definidos pela sua empresa."],
  ["Users", "Uma equipa, funções claras", "Administradores, gestores e colaboradores com as permissões certas."],
  ["Paperclip", "Tudo na mesma ficha", "Clientes, fornecedores, documentos, notas e histórico de alterações."],
];

// Página de acesso: o cartão do Clerk fica centrado e o painel da marca só aparece em ecrãs largos.
export default function AuthLayout({ children }) {
  useEffect(() => { document.getElementById("boot")?.remove(); document.title = "Entrar · Cais"; }, []);
  return (
    <div className="auth" data-testid="auth-page">
      <aside className="auth-brand" aria-label="Sobre o Cais">
        <p className="auth-logo"><img src="/assets/icone.svg" width="44" height="44" alt="" /><span>Cais</span></p>
        <h1>Encomendas <b>sob controlo</b>, do pedido à entrega.</h1>
        <ul>
          {points.map(([icon, title, text]) => (
            <li key={title}><span className="tile"><Icon name={icon} /></span><div><strong>{title}</strong><p>{text}</p></div></li>
          ))}
        </ul>
        <p className="auth-note">Cada empresa trabalha num espaço próprio, com dados totalmente separados.</p>
      </aside>
      <main className="auth-form" id="main" tabIndex={-1}>
        <p className="auth-logo compact"><img src="/assets/icone.svg" width="36" height="36" alt="" /><span>Cais</span></p>
        {children}
      </main>
    </div>
  );
}
