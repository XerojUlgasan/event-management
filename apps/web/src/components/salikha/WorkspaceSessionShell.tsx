import { useEffect, useState, type ComponentProps } from "react";
import {
  endSession,
  subscribeSignedOutElsewhere,
} from "../../lib/data/auth/session";
import { LOGIN_PATH } from "../../lib/navigation/login-continuation";
import { DemoWorkspaceShell } from "./DemoWorkspaceShell";

export function WorkspaceSessionShell({
  children,
  ...props
}: Omit<
  ComponentProps<typeof DemoWorkspaceShell>,
  "onSignOut" | "signOutError"
>) {
  const [error, setError] = useState("");

  useEffect(
    () =>
      subscribeSignedOutElsewhere(() => window.location.replace(LOGIN_PATH)),
    [],
  );

  async function signOut() {
    try {
      await endSession();
      window.location.assign(LOGIN_PATH);
    } catch {
      setError("Could not sign out. Please try again.");
    }
  }

  return (
    <DemoWorkspaceShell
      {...props}
      onSignOut={() => void signOut()}
      signOutError={error}
    >
      {children}
    </DemoWorkspaceShell>
  );
}
