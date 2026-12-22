import { createRoot } from "react-dom/client";
import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Show, SignIn, SignUp } from "@clerk/react";
import ClerkAuthProvider from "./auth/ClerkAuthProvider.jsx";
import AuthLayout from "./auth/AuthLayout.jsx";
import Portal from "./Portal.jsx";
const Workspace = lazy(() => import("./Workspace.jsx"));
import sprite from "./app/icons.js";
import "./styles/styles.css";
import "./styles/orders.css";
import "./styles/ui.css";
import "./styles/app.css";
import "./styles/refinements.css";
import "./styles/accessibility.css";
import "./styles/order-wizard.css";
import "./styles/workspace.css";
import "./styles/dispatch.css";
import "./styles/order-detail.css";
import "./styles/expedition.css";
import "./styles/editorial.css";
import "./styles/action-colors.css";
import "./styles/operations.css";
import "./styles/order-list.css";
import "./styles/hierarchy.css";
import "./styles/reflow.css";

document.getElementById("icons").innerHTML = sprite;

const portalToken = window.location.hash.startsWith("#portal/") ? window.location.hash.slice(8) : "";
createRoot(document.getElementById("root")).render(portalToken ? <Portal token={portalToken}/> :
  <BrowserRouter>
    <ClerkAuthProvider>
      <Routes>
        <Route path="/sign-in/*" element={<AuthLayout><SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" withSignUp /></AuthLayout>} />
        <Route path="/sign-up/*" element={<AuthLayout><SignUp routing="path" path="/sign-up" signInUrl="/sign-in" /></AuthLayout>} />
        <Route path="*" element={<>
          <Show when="signed-in"><Suspense fallback={<div className="loading" role="status" data-testid="workspace-loading">A abrir o seu espaço de trabalho…</div>}><Workspace /></Suspense></Show>
          <Show when="signed-out"><Navigate to="/sign-in" replace /></Show>
        </>} />
      </Routes>
    </ClerkAuthProvider>
  </BrowserRouter>
);
