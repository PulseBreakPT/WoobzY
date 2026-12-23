import { createRoot } from "react-dom/client";
import { lazy, Suspense, useEffect } from "react";
import { bootOpen } from "./boot.js";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Show, SignIn, SignUp } from "@clerk/react";
import ClerkAuthProvider from "./auth/ClerkAuthProvider.jsx";
import AuthLayout from "./auth/AuthLayout.jsx";
import Portal from "./Portal.jsx";
const Workspace = lazy(() => import("./Workspace.jsx"));
import sprite from "./app/icons.js";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/controls.css";
import "./styles/action-colors.css";
import "./styles/shell.css";
import "./styles/masthead.css";
import "./styles/dashboard.css";
import "./styles/orders.css";
import "./styles/dossier.css";
import "./styles/records.css";
import "./styles/dialogs.css";
import "./styles/wizard.css";
import "./styles/operations.css";
import "./styles/desk.css";
import "./styles/public.css";

// Depois do início de sessão, o ecrã de abertura cobre a espera pela aplicação.
function Opening() { useEffect(bootOpen, []); return null; }

document.getElementById("icons").innerHTML = sprite;

const clientToken = window.location.hash.startsWith("#cliente/") ? window.location.hash.slice(9) : "";
// Abre sem rede e atualiza-se sozinha quando há.
if (import.meta.env.PROD && "serviceWorker" in navigator) window.addEventListener("load", async () => {
  try {
    await navigator.serviceWorker.register("/sw.js");
    const { active } = await navigator.serviceWorker.ready;
    // A primeira visita carregou antes de haver quem guardasse: entrega-se a lista do que já foi usado.
    setTimeout(() => active.postMessage([...new Set(performance.getEntriesByType("resource").map(entry => entry.name.split("#")[0]).filter(name => name.startsWith(location.origin + "/assets/")))]), 3000);
  } catch { /* sem isto a aplicação funciona na mesma, só não abre sem rede */ }
});

const portalToken = window.location.hash.startsWith("#portal/") ? window.location.hash.slice(8) : "";
if (clientToken) import("./app/public-client-area.js").then(area => area.mountPublicClientArea(document.getElementById("root"), clientToken));
else createRoot(document.getElementById("root")).render(portalToken ? <Portal token={portalToken}/> :
  <BrowserRouter>
    <ClerkAuthProvider>
      <Routes>
        <Route path="/sign-in/*" element={<AuthLayout><SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" withSignUp /></AuthLayout>} />
        <Route path="/sign-up/*" element={<AuthLayout><SignUp routing="path" path="/sign-up" signInUrl="/sign-in" /></AuthLayout>} />
        <Route path="*" element={<>
          <Show when="signed-in"><Suspense fallback={<Opening />}><Workspace /></Suspense></Show>
          <Show when="signed-out"><Navigate to="/sign-in" replace /></Show>
        </>} />
      </Routes>
    </ClerkAuthProvider>
  </BrowserRouter>
);
