import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Show, SignIn, SignUp } from "@clerk/react";
import ClerkAuthProvider from "./auth/ClerkAuthProvider.jsx";
import AuthLayout from "./auth/AuthLayout.jsx";
import Workspace from "./Workspace.jsx";
import sprite from "./app/icons.js";
import "./styles/styles.css";
import "./styles/orders.css";
import "./styles/ui.css";

document.getElementById("icons").innerHTML = sprite;

createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <ClerkAuthProvider>
      <Routes>
        <Route path="/sign-in/*" element={<AuthLayout><SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" withSignUp /></AuthLayout>} />
        <Route path="/sign-up/*" element={<AuthLayout><SignUp routing="path" path="/sign-up" signInUrl="/sign-in" /></AuthLayout>} />
        <Route path="*" element={<>
          <Show when="signed-in"><Workspace /></Show>
          <Show when="signed-out"><Navigate to="/sign-in" replace /></Show>
        </>} />
      </Routes>
    </ClerkAuthProvider>
  </BrowserRouter>
);
