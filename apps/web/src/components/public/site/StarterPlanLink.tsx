import { NotificationProvider } from "@event-management/ui";
import { useEffect, useState } from "react";
import { AuthProvider, useAuth } from "../../../lib/auth/AuthProvider";
import {
  starterEntryPath,
  starterLoginDestination,
  starterLoginHref,
} from "../../app/routes";
import { AuthDialog } from "../../auth/AuthDialog";

export function StarterPlanLink() {
  return (
    <NotificationProvider>
      <AuthProvider revalidateSignedOut>
        <StarterPlanAction />
      </AuthProvider>
    </NotificationProvider>
  );
}

function StarterPlanAction() {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const organizer = profile?.organizerMemberships[0];
  const label = organizer?.setupRequired
    ? "Finish organizer setup"
    : organizer
      ? "Open organizer billing"
      : "Choose Starter";

  if (profile?.role === "super_admin" && !open)
    return <p className="salikha-note">Sign in as a customer to subscribe.</p>;

  return (
    <>
      <a
        className="button button-primary salikha-primary"
        href={profile ? starterEntryPath(profile) : starterLoginHref}
        aria-haspopup={profile ? undefined : "dialog"}
        data-login-dialog={profile ? undefined : ready ? "ready" : "pending"}
        data-login-destination={profile ? undefined : starterLoginDestination}
        onClick={(event) => {
          if (
            profile ||
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          )
            return;

          event.preventDefault();
          setOpen(true);
        }}
      >
        {label}
      </a>
      {open && (
        <AuthDialog
          title="Continue with Starter"
          intro="Sign in or create an account to continue."
          onAuthenticated={(session) =>
            window.location.assign(starterEntryPath(session))
          }
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
