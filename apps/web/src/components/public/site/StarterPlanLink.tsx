import { NotificationProvider } from "@event-management/ui";
import { useState } from "react";
import { AuthProvider, useAuth } from "../../../lib/auth/AuthProvider";
import type { Profile } from "../../../lib/data/auth/session";
import {
  organizerBillingHref,
  organizerSetupHref,
  platformPath,
  starterCheckoutPath,
} from "../../../lib/navigation/salikha-routes";
import { AuthDialog } from "../../auth/AuthDialog";

const signInHref = `/login?next=${encodeURIComponent(starterCheckoutPath)}`;

function starterEntry(profile: Profile) {
  if (profile.role === "super_admin") return platformPath;

  const organizer = profile.organizerMemberships[0];

  if (organizer?.setupRequired) return organizerSetupHref(organizer.id);

  return organizer ? organizerBillingHref(organizer.id) : starterCheckoutPath;
}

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
  const organizer = profile?.organizerMemberships[0];
  const label = organizer?.setupRequired
    ? "Finish organizer setup"
    : organizer
      ? "Open organizer billing"
      : "Choose Starter";

  if (profile?.role === "super_admin")
    return <p className="salikha-note">Sign in as a customer to subscribe.</p>;

  return (
    <>
      <a
        className="button button-primary salikha-primary"
        href={profile ? starterEntry(profile) : signInHref}
        aria-haspopup={profile ? undefined : "dialog"}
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
          intro="Sign in or create an account to continue to checkout."
          onAuthenticated={(session) =>
            window.location.assign(starterEntry(session))
          }
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
