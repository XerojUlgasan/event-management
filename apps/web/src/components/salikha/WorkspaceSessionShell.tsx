import { useState, type ComponentProps } from "react";
import { endSession } from "../../lib/data/auth/session";
import { DemoWorkspaceShell } from "./DemoWorkspaceShell";

export function WorkspaceSessionShell({
  children,
  ...props
}: Omit<ComponentProps<typeof DemoWorkspaceShell>, "onSignOut">) {
  const [error, setError] = useState("");

  async function signOut() {
    try {
      await endSession();
      window.location.assign("/login");
    } catch {
      setError("Could not sign out. Please try again.");
    }
  }

  return (
    <DemoWorkspaceShell {...props} onSignOut={() => void signOut()}>
      {error && <p role="alert">{error}</p>}
      {children}
    </DemoWorkspaceShell>
  );
}
