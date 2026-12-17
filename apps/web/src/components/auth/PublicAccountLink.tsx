import { NotificationProvider } from "@event-management/ui";
import { useState } from "react";
import { AuthProvider, useAuth } from "../../lib/auth/AuthProvider";
import {
  appHome,
  canUseCustomerWorkspace,
  loginReturnPath,
} from "../app/routes";
import { AuthDialog } from "./AuthDialog";

type PublicAccountLinkProps = {
  className?: string;
  loginHref?: string;
  customerHref?: string;
};

export function PublicAccountLink(props: PublicAccountLinkProps) {
  return (
    <NotificationProvider>
      <AuthProvider revalidateSignedOut>
        <AccountLink {...props} />
      </AuthProvider>
    </NotificationProvider>
  );
}

export function AccountLink({
  className,
  loginHref,
  customerHref,
}: PublicAccountLinkProps) {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  const accountHref =
    profile && customerHref && canUseCustomerWorkspace(profile)
      ? customerHref
      : profile
        ? appHome(profile)
        : (loginHref ?? "/login");

  return (
    <>
      <a
        className={className}
        href={accountHref}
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
        {profile ? "Account" : "Sign in"}
      </a>
      {open && (
        <AuthDialog
          showWorkspaceSelector={loginHref === undefined}
          onClose={() => setOpen(false)}
          onAuthenticated={(profile, workspace) => {
            if (customerHref && canUseCustomerWorkspace(profile)) {
              window.location.assign(customerHref);

              return;
            }

            if (workspace === "organizer") {
              window.location.assign(
                loginReturnPath(profile, "?workspace=organizer"),
              );

              return;
            }

            setOpen(false);
          }}
        />
      )}
    </>
  );
}
