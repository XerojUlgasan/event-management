import { NotificationProvider } from "@event-management/ui";
import { useEffect, useState } from "react";
import { AuthProvider, useAuth } from "../../lib/auth/AuthProvider";
import {
  appHome,
  canUseCustomerWorkspace,
  loginDestinationWorkspace,
  loginReturnPath,
  workspaceReturnPath,
} from "../app/routes";
import { LOGIN_PATH } from "../../lib/navigation/login-continuation";
import { AuthDialog } from "./AuthDialog";

type PublicAccountLinkProps = {
  className?: string;
  customerHref?: string;
  loginDestination?: string;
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
  customerHref,
  loginDestination,
}: PublicAccountLinkProps) {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const destinationWorkspace = loginDestinationWorkspace(loginDestination);
  const accountHref =
    profile && customerHref && canUseCustomerWorkspace(profile)
      ? customerHref
      : profile
        ? appHome(profile)
        : LOGIN_PATH;

  return (
    <>
      <a
        className={className}
        href={accountHref}
        aria-haspopup={profile ? undefined : "dialog"}
        data-login-dialog={profile ? undefined : ready ? "ready" : "pending"}
        data-login-destination={
          profile ? undefined : (loginDestination ?? customerHref)
        }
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
          showWorkspaceSelector
          initialWorkspace={destinationWorkspace}
          onClose={() => setOpen(false)}
          onAuthenticated={(profile, workspace) => {
            if (
              loginDestination !== undefined &&
              workspace === destinationWorkspace
            ) {
              const target =
                workspaceReturnPath(profile, loginDestination) ??
                appHome(profile);

              window.location.assign(target);

              return;
            }

            if (customerHref && workspace === "customer") {
              if (canUseCustomerWorkspace(profile))
                window.location.assign(customerHref);
              else setOpen(false);

              return;
            }

            if (workspace) {
              window.location.assign(
                loginReturnPath(profile, "", null, "", workspace),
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
