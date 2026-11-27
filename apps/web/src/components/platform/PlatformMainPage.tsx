import { useState } from "react";
import { Button, Icon, NotificationProvider } from "@event-management/ui";
import { AuthProvider, useAuth } from "../../lib/auth/AuthProvider";
import { firstName } from "../../lib/utils/formatting/name";
import {
  organizerPlans,
  platformLoginHref,
  platformName,
  type OrganizerPlan,
} from "../../lib/utils/platform/platform";
import { AccountActivity } from "./AccountActivity";
import { OrganizerOnboarding } from "./OrganizerOnboarding";

type MainProps = {
  organizer: boolean;
  plan: OrganizerPlan;
  next: string;
};

function MainContent({ organizer, plan, next }: MainProps) {
  const { status, profile, signOut, error } = useAuth();
  const [signingOut, setSigningOut] = useState(false);

  if (status === "loading")
    return (
      <div className="gather-wrap gather-account-body">
        <h1>My {platformName}</h1>
        <p role="status">Checking your account…</p>
      </div>
    );

  if (!profile)
    return (
      <section className="gather-wrap gather-welcome">
        <div className="gather-welcome-copy">
          <p className="gather-overline">
            {organizer
              ? "For event organizers"
              : `Your ${platformName} account`}
          </p>
          <h1>
            {organizer
              ? `Start with ${organizerPlans[plan]}.`
              : "Your events, together."}
          </h1>
          <p className="gather-account-lede">
            {organizer
              ? "Sign in to try organizer setup with a demo subscription and business verification."
              : "Sign in to follow your event inquiries and pick up where you left off with each organizer."}
          </p>
          {error && (
            <p role="alert">
              We couldn’t check your session. Reload to try again.
            </p>
          )}
          <div className="gather-account-actions">
            <a className="button button-primary" href={platformLoginHref(next)}>
              Sign in <Icon name="arrow" size={16} />
            </a>
            <a
              className="button button-secondary"
              href={platformLoginHref(next, true)}
            >
              Create an account
            </a>
          </div>
          <a
            className="gather-text-link"
            href={organizer ? "/pricing" : "/event-organizers"}
          >
            {organizer ? "Compare plans" : "Browse event organizers"}{" "}
            <Icon name="arrow" size={16} />
          </a>
        </div>
        <img
          className="gather-welcome-photo"
          src="/images/wedding.jpg"
          alt="Flowers and linen arranged for an event"
        />
      </section>
    );

  const name = profile.displayName && firstName(profile.displayName);
  const organizerHref = `/main?view=organizer&plan=${plan}`;

  return (
    <div className="gather-wrap gather-account-body">
      <header className="gather-account-heading">
        <div>
          <p className="gather-overline">My {platformName}</p>
          <h1>{name ? `Welcome, ${name}.` : "Welcome back."}</h1>
        </div>
        <Button
          variant="secondary"
          pending={signingOut}
          onClick={() => {
            setSigningOut(true);
            void signOut()
              .catch(() => {})
              .finally(() => setSigningOut(false));
          }}
        >
          Sign out
        </Button>
      </header>
      <nav className="gather-account-nav" aria-label="Account">
        <a href="/main" aria-current={organizer ? undefined : "page"}>
          {profile.role === "customer" ? "Event activity" : "Workspaces"}
        </a>
        <a href={organizerHref} aria-current={organizer ? "page" : undefined}>
          Organizer setup
        </a>
      </nav>
      {organizer ? (
        <OrganizerOnboarding
          key={profile.id}
          profileId={profile.id}
          selectedPlan={plan}
        />
      ) : profile.role === "customer" ? (
        <AccountActivity key={profile.id} profileId={profile.id} />
      ) : (
        <section className="gather-surface gather-stack">
          <h2>Organizer workspaces</h2>
          <p>Open your organizer’s workspace using this account.</p>
          <div className="gather-account-actions">
            <a className="button button-secondary" href="/amac/app">
              AMAC workspace
            </a>
            <a className="button button-secondary" href="/luna/app">
              Luna workspace
            </a>
          </div>
        </section>
      )}
    </div>
  );
}

export function PlatformMainPage(props: MainProps) {
  return (
    <NotificationProvider>
      <AuthProvider>
        <MainContent {...props} />
      </AuthProvider>
    </NotificationProvider>
  );
}
