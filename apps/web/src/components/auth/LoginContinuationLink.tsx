import { ActionLink } from "@event-management/ui";
import {
  LOGIN_PATH,
  rememberLoginContinuation,
} from "../../lib/navigation/login-continuation";
import { organizerEntryPath, type OrganizerLoginIntent } from "../app/routes";

type LoginContinuationLinkProps = {
  intent: OrganizerLoginIntent;
  label: string;
  variant?: "text" | "solid";
  className?: string;
};

export function LoginContinuationLink({
  intent,
  label,
  variant,
  className,
}: LoginContinuationLinkProps) {
  const destination = organizerEntryPath(intent);

  return (
    <span className="contents" data-login-destination={destination}>
      <ActionLink
        href={LOGIN_PATH}
        variant={variant}
        className={className}
        onClick={() => rememberLoginContinuation(destination)}
      >
        {label}
      </ActionLink>
    </span>
  );
}
