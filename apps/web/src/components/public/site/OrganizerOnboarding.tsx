import { useEffect, useState, type SubmitEvent } from "react";
import {
  ActionLink,
  Button,
  FormField,
  Input,
  NotificationProvider,
  Select,
  Toast,
} from "@event-management/ui";
import { createDemoOrganizer } from "../../../lib/services/salikha/organizers";
import {
  demoAccountOwnerId,
  demoBusinessHref,
  getDemoPersonId,
  getManagedDemoOrganizers,
  setDemoPersonId,
  subscribeDemoPerson,
} from "../../../lib/services/salikha/person";
import type { DemoPlan } from "../../../demo/salikha/organizers";
import {
  demoPeople,
  type DemoPersonId,
  type DemoWorkspaceOwnerId,
} from "../../../demo/salikha/person";
import { organizerWorkspaceHref } from "../../../lib/navigation/salikha-routes";
import {
  getDemoSessionFallback,
  setDemoSessionFallback,
} from "../../../lib/services/salikha/demo-session-mode";
import { AuthProvider, useAuth } from "../../../lib/auth/AuthProvider";
import { organizerEntryPath, organizerLoginHref } from "../../app/routes";

export function OrganizerOnboarding(props: {
  plan?: DemoPlan;
  accountMode?: boolean;
}) {
  return (
    <NotificationProvider>
      <AuthProvider revalidateSignedOut>
        <OrganizerOnboardingContent {...props} />
      </AuthProvider>
    </NotificationProvider>
  );
}

function OrganizerOnboardingContent({
  plan,
  accountMode = false,
}: {
  plan?: DemoPlan;
  accountMode?: boolean;
}) {
  const intent = { action: "create", plan } as const;
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [person, setPerson] = useState<DemoPersonId>("visitor");
  const { profile, sessionCheck, refreshSession } = useAuth();
  const [localMode, setLocalMode] = useState(getDemoSessionFallback);
  const fallbackActive = localMode && sessionCheck === "unavailable";
  const owner: DemoWorkspaceOwnerId | null =
    !fallbackActive &&
    sessionCheck === "verified" &&
    profile?.role === "customer"
      ? demoAccountOwnerId(profile.id)
      : null;
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (sessionCheck === "verified" || sessionCheck === "unauthorized") {
      setDemoSessionFallback(false);
      setLocalMode(false);
    }
  }, [sessionCheck]);

  useEffect(() => {
    const sync = () => setPerson(getDemoPersonId());

    sync();
    const unsubscribe = subscribeDemoPerson(sync);

    return () => {
      unsubscribe();
    };
  }, []);

  async function createWorkspace(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (creating) return;

    if (!name.trim()) {
      setError("Enter your business name.");

      return;
    }

    setCreating(true);

    if (owner) {
      try {
        const profile = await refreshSession(true);

        if (
          !profile ||
          profile.role !== "customer" ||
          demoAccountOwnerId(profile.id) !== owner
        )
          throw new Error("Account changed");
      } catch {
        setError(
          "Your account could not be verified. Sign in again and reload this page.",
        );
        setCreating(false);

        return;
      }
    }

    try {
      const workspace = createDemoOrganizer(
        name,
        plan,
        owner ?? getDemoPersonId(),
      );

      window.location.assign(organizerWorkspaceHref(workspace.id));
    } catch {
      setCreating(false);
      setError(
        "This browser couldn't save your workspace. Allow local storage and try again.",
      );
    }
  }

  if (sessionCheck === "checking")
    return <p role="status">Checking your account…</p>;

  if (sessionCheck === "unavailable" && !fallbackActive)
    return (
      <div className="salikha-form" role="alert">
        <p>
          We could not check your account. Try again or use a sample workspace
          in this browser.
        </p>
        <Button onClick={() => void refreshSession().catch(() => {})}>
          Try again
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setDemoSessionFallback(true);
            setLocalMode(true);
          }}
        >
          Continue in demo
        </Button>
      </div>
    );

  if (accountMode && !owner && !fallbackActive)
    return (
      <div className="salikha-form">
        <p>Sign in to create a workspace for your account.</p>
        <ActionLink href={organizerLoginHref(intent)}>Sign in</ActionLink>
        <ActionLink href={organizerEntryPath(intent, false)}>
          Continue in demo
        </ActionLink>
      </div>
    );

  const managed = getManagedDemoOrganizers(owner ?? person);
  const existingHref = managed.length
    ? demoBusinessHref(managed, owner ?? person)
    : organizerLoginHref({ action: "open" });

  return (
    <form className="salikha-form" onSubmit={createWorkspace}>
      {!owner && (
        <ActionLink href={organizerLoginHref(intent)}>
          Sign in to create with my account
        </ActionLink>
      )}
      {plan && (
        <p className="salikha-note">
          Selected plan: {plan === "studio" ? "Studio" : "Starter"}. You can
          change it at checkout.
        </p>
      )}
      <FormField label="Business name">
        {(props) => (
          <Input
            {...props}
            required
            maxLength={100}
            value={name}
            placeholder="e.g. Styled by AMAC"
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
          />
        )}
      </FormField>
      {error && (
        <Toast tone="danger" placement="inline">
          {error}
        </Toast>
      )}
      <Button
        type="submit"
        icon="arrow"
        className="salikha-primary"
        disabled={creating}
      >
        Create demo workspace
      </Button>
      {(!owner || managed.length > 0) && (
        <ActionLink href={existingHref}>Open my workspace</ActionLink>
      )}
      {!owner && (
        <details>
          <summary>Switch demo person</summary>
          <FormField
            label="Demo person"
            description="Choose whose sample workspaces to open in this browser."
          >
            {(props) => (
              <Select
                {...props}
                value={person}
                onChange={(event) => {
                  try {
                    setDemoPersonId(event.target.value as DemoPersonId);
                  } catch {
                    setError("This browser couldn't save your demo selection.");
                  }
                }}
              >
                {demoPeople.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        </details>
      )}
    </form>
  );
}
