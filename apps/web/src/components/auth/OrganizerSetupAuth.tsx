import {
  ActionLink,
  Button,
  Icon,
  NotificationProvider,
  PageHeader,
  Panel,
} from "@event-management/ui";
import { useEffect, useRef, useState } from "react";
import { AuthProvider } from "../../lib/auth/AuthProvider";
import {
  organizerSetupDialogHref,
  type OrganizerSetupLocation,
} from "../../lib/navigation/salikha-routes";
import { appHome, workspaceReturnPath } from "../app/routes";
import { AuthDialog } from "./AuthDialog";

export function OrganizerSetupAuth({
  setup,
  backHref = "/for-organizers",
  backLabel = "Back to For organizers",
}: {
  setup: OrganizerSetupLocation;
  backHref?: string;
  backLabel?: string;
}) {
  const [open, setOpen] = useState(true);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  const target = organizerSetupDialogHref(setup);
  const description = setup.returningFromPayment
    ? "Sign in to check your payment and continue setting up your workspace."
    : "Sign in or create an account to continue. Your storefront stays private until you publish it.";
  const dialogIntro = setup.returningFromPayment
    ? "Sign in to check your payment and continue."
    : "Sign in or create an account to continue.";

  useEffect(() => {
    if (wasOpen.current && !open)
      triggerRef.current?.focus({ preventScroll: true });

    wasOpen.current = open;
  }, [open]);

  return (
    <NotificationProvider>
      <AuthProvider revalidateSignedOut>
        <div className="organizer-setup-auth">
          <PageHeader
            title="Set up your event business"
            description={description}
          />
          <Panel
            as="section"
            className="organizer-picker-empty"
            aria-labelledby="organizer-setup-signin"
          >
            <span className="organizer-picker-empty-icon">
              <Icon name="users" size={26} />
            </span>
            <h2 id="organizer-setup-signin">Sign in to continue</h2>
            <p>{dialogIntro}</p>
            <div className="organizer-setup-auth-actions">
              <Button ref={triggerRef} onClick={() => setOpen(true)}>
                Sign in to continue
              </Button>
              <ActionLink href={backHref}>{backLabel}</ActionLink>
            </div>
          </Panel>
          {open && (
            <AuthDialog
              title="Set up your event business"
              intro={dialogIntro}
              onClose={() => setOpen(false)}
              onAuthenticated={(profile) => {
                window.location.replace(
                  workspaceReturnPath(profile, target) ?? appHome(profile),
                );
              }}
            />
          )}
        </div>
      </AuthProvider>
    </NotificationProvider>
  );
}
