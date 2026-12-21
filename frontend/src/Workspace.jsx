import "./styles/expedition.css";
import { useEffect, useRef } from "react";
import { useAuth, useClerk, useUser } from "@clerk/react";
import { mountApp } from "./app/core.js";

// Liga a sessão do Clerk à aplicação: a interface da plataforma vive dentro deste elemento.
export default function Workspace() {
  const { getToken, signOut } = useAuth();
  const { user } = useUser();
  const clerk = useClerk();
  const host = useRef(null);
  const session = useRef({});
  session.current = { getToken, signOut, clerk };

  useEffect(() => {
    document.getElementById("boot")?.remove();
    return mountApp(host.current, {
      getToken: () => session.current.getToken(),
      signOut: () => session.current.signOut({ redirectUrl: "/sign-in" }),
      openAccount: () => session.current.clerk.openUserProfile(),
    });
  }, [user?.id]);

  return <div id="app" ref={host} data-testid="app-root" />;
}
