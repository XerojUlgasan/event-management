import { NotificationProvider } from "@event-management/ui";
import { useState } from "react";
import { AuthProvider, useAuth } from "../../lib/auth/AuthProvider";
import { appHome } from "../app/routes";
import { AuthDialog } from "./AuthDialog";

type PublicAccountLinkProps = { className?: string; loginHref?: string };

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
  loginHref = "/login",
}: PublicAccountLinkProps) {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);

  return (
    <>
      <a
        className={className}
        href={profile ? appHome(profile) : loginHref}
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
          onClose={() => setOpen(false)}
          onAuthenticated={() => setOpen(false)}
        />
      )}
    </>
  );
}
