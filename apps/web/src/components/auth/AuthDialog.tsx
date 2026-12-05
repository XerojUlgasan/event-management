import { Dialog } from "@event-management/ui";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../lib/auth/AuthProvider";
import type { Profile } from "../../lib/data/auth/session";
import { AuthForm } from "./AuthForm";

export function AuthDialog({
  title = "Your account",
  intro,
  onAuthenticated,
  onClose,
}: {
  title?: string;
  intro?: string;
  onAuthenticated: (profile: Profile) => void;
  onClose: () => void;
}) {
  const { profile, status, clearError } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const completed = useRef(false);

  useEffect(() => {
    if (status !== "signed-in" || !profile || completed.current) return;

    completed.current = true;
    window.dispatchEvent(new Event("clemora:session-check"));
    onAuthenticated(profile);
  }, [onAuthenticated, profile, status]);

  return (
    <Dialog
      className="auth-dialog"
      title={title}
      intro={intro}
      onClose={() => {
        if (submitting || completed.current) return;

        clearError();
        onClose();
      }}
    >
      <AuthForm onSubmittingChange={setSubmitting} />
    </Dialog>
  );
}
