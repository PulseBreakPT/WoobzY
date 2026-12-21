import AuthLayout from "./AuthLayout.jsx";
import { lazy, Suspense, useEffect, useState } from "react";
import { BACKEND_URL } from "../app/backend-url.js";
import { useNavigate } from "react-router-dom";
import { ClerkProvider } from "@clerk/react";
import { dark } from "@clerk/ui/themes";

// Marca do Clerk: aplica-se ao início de sessão, ao registo e à gestão da conta.
const DemoWorkspace = lazy(() => import('../DemoWorkspace.jsx'));
const variables = { colorPrimary: "#c7102e", fontFamily: '"DM Sans", system-ui, sans-serif', borderRadius: "10px" };
const appearance = (isDark) =>
  isDark ? { theme: dark, variables, captcha: { theme: "dark" } } : { variables };

// Textos em português para os ecrãs de acesso.
const localization = {
  locale: "pt-PT",
  dividerText: "ou",
  formButtonPrimary: "Continuar",
  socialButtonsBlockButton: "Continuar com {{provider|titleize}}",
  formFieldLabel__emailAddress: "Email",
  formFieldLabel__password: "Palavra-passe",
  formFieldLabel__firstName: "Nome",
  formFieldLabel__lastName: "Apelido",
  formFieldInputPlaceholder__emailAddress: "nome@empresa.pt",
  formFieldInputPlaceholder__password: "A sua palavra-passe",
  formFieldAction__forgotPassword: "Esqueceu-se da palavra-passe?",
  backButton: "Voltar",
  signIn: {
    start: {
      title: "Entrar no Cais", titleCombined: "Entrar no Cais",
      subtitle: "Inicie sessão para gerir as encomendas da sua equipa.",
      subtitleCombined: "Inicie sessão ou crie a conta da sua empresa.",
      actionText: "Ainda não tem conta?", actionLink: "Criar conta",
    },
    password: { title: "Introduza a palavra-passe", subtitle: "Para continuar no Cais", actionLink: "Usar outro método" },
    emailCode: { title: "Verifique o seu email", subtitle: "Enviámos um código para continuar no Cais", formTitle: "Código de verificação", resendButton: "Não recebeu o código? Reenviar" },
  },
  signUp: {
    start: {
      title: "Criar conta", titleCombined: "Criar conta",
      subtitle: "Comece a gerir as encomendas da sua empresa.", subtitleCombined: "Comece a gerir as encomendas da sua empresa.",
      actionText: "Já tem conta?", actionLink: "Entrar",
    },
    emailCode: { title: "Verifique o seu email", subtitle: "Introduza o código que enviámos para o seu email", formTitle: "Código de verificação", resendButton: "Não recebeu o código? Reenviar" },
  },
  userProfile: { navbar: { title: "Conta", description: "Gerir os dados da conta.", account: "Perfil", security: "Segurança" } },
};


function useDarkTheme() {
  const read = () => document.documentElement.dataset.theme === "dark";
  const [isDark, setIsDark] = useState(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setIsDark(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return isDark;
}

// Starts Clerk from the backend's runtime config, so deploy's live keys need no rebuild.
// Must render inside <BrowserRouter> so Clerk navigates without reloading.
export default function ClerkAuthProvider({ children }) {
  const navigate = useNavigate();
  const isDark = useDarkTheme();
  const [config, setConfig] = useState(null);
  const [unavailable, setUnavailable] = useState(false);

  // Retries while the backend restarts (e.g. right after provisioning): the app's
  // Clerk components crash if they ever render without <ClerkProvider>.
  useEffect(() => {
    let cancelled = false;
    const load = async (attempt = 0) => {
      try {
        const cfg = await (await fetch(`${BACKEND_URL}/api/clerk/config`)).json();
        if (cfg.maintenance && !cancelled) return setUnavailable(true);
        if (cfg.enabled || cfg.demo === true) return cancelled || setConfig(cfg);
      } catch {}
      if (cancelled) return;
      if (attempt >= 20) {
        document.getElementById("boot")?.remove();
        return setUnavailable(true);
      }
      setTimeout(() => load(attempt + 1), 1500);
    };
    load();
    return () => { cancelled = true; };
  }, []);

  if (unavailable) return <AuthLayout><section data-testid="auth-unavailable" role="status" style={{maxWidth:360,padding:24}}>
    <h1>Início de sessão indisponível</h1>
    <p style={{margin:"16px 0",lineHeight:1.55}}>A ligação ao serviço de autenticação ainda não está disponível. Tenta novamente mais tarde.</p>
    <button type="button" onClick={()=>window.location.reload()} style={{background:"#c7102e",color:"white",border:0,borderRadius:10,padding:"12px 18px",cursor:"pointer"}}>Tentar novamente</button>
  </section></AuthLayout>;
  if (!config) return null;
  if (config.demo === true && !config.enabled) return <Suspense fallback={null}><DemoWorkspace /></Suspense>;
  return (
    <ClerkProvider
      publishableKey={config.publishable_key}
      proxyUrl={config.proxy_url || undefined}
      appearance={appearance(isDark)}
      localization={localization}
      routerPush={(to) => navigate(to)}
      routerReplace={(to) => navigate(to, { replace: true })}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      signInFallbackRedirectUrl="/"
      signUpFallbackRedirectUrl="/"
      afterSignOutUrl="/"
    >
      {children}
    </ClerkProvider>
  );
}
