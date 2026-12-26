import { useEffect, useRef, useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  Icon,
  PageHeader,
  Panel,
  Toast,
} from "@event-management/ui";
import {
  subscribeSignedOutElsewhere,
  type OrganizerMembership,
  type OrganizerSummary,
} from "../../../../lib/data/auth/session";
import { LOGIN_PATH } from "../../../../lib/navigation/login-continuation";
import {
  organizerSetupDialogHref,
  organizerSetupLocation,
  organizerWorkspaceHref,
  organizerWorkspacesPath,
  type OrganizerSetupLocation,
} from "../../../../lib/navigation/salikha-routes";
import {
  navigateWorkspace,
  useWorkspaceLocation,
} from "../../../../lib/navigation/workspace-navigation";
import { initialsFromName } from "../../../../lib/utils/formatting/name";
import { OrganizerOnboardingDialog } from "./OrganizerOnboardingDialog";

export function OrganizerWorkspacePicker({
  accountId,
  memberships,
  initialDraft,
  draftUnavailable,
  initialLocation,
}: {
  accountId: string;
  memberships: OrganizerMembership[];
  initialDraft: OrganizerSummary | null;
  draftUnavailable: boolean;
  initialLocation: string;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const { search } = useWorkspaceLocation(initialLocation);
  const params = new URLSearchParams(search);
  const setup =
    params.get("setup") === "1" ? organizerSetupLocation(params) : null;
  const openedFromPicker = useRef(false);
  const restoreSetupFocus = useRef(false);
  const setupAction = useRef<HTMLButtonElement>(null);
  const hasWorkspaces = memberships.length > 0;
  const setupOpen = setup !== null;

  useEffect(
    () =>
      subscribeSignedOutElsewhere(() => window.location.replace(LOGIN_PATH)),
    [],
  );

  useEffect(() => {
    if (setupOpen || !restoreSetupFocus.current) return;

    restoreSetupFocus.current = false;
    setupAction.current?.focus({ preventScroll: true });
  }, [setupOpen]);

  function openSetup(location?: OrganizerSetupLocation) {
    openedFromPicker.current = true;
    navigateWorkspace(organizerSetupDialogHref(location));
  }

  function closeSetup() {
    // The draft action can replace the original launcher after saving.
    restoreSetupFocus.current = true;

    if (openedFromPicker.current) {
      openedFromPicker.current = false;
      window.history.back();
    } else navigateWorkspace(organizerWorkspacesPath, true);
  }

  function onSaved(organizer: OrganizerSummary) {
    setDraft(organizer);
    const current = new URLSearchParams(window.location.search);

    if (current.get("setup") === "1")
      navigateWorkspace(
        organizerSetupDialogHref({
          ...organizerSetupLocation(current),
          organizerId: organizer.id,
        }),
        true,
      );
  }

  return (
    <div className="organizer-picker-page">
      <a className="sr-only focus:not-sr-only" href="#organizer-picker">
        Skip to workspaces
      </a>
      <header className="organizer-picker-header">
        <a
          className="organizer-picker-brand demo-wordmark"
          href="/"
          translate="no"
        >
          <Icon name="spark" size={22} />
          SALIKHA
        </a>
      </header>
      <main id="organizer-picker" className="organizer-picker" tabIndex={-1}>
        <PageHeader
          title="Organizer workspaces"
          description={
            hasWorkspaces
              ? "Choose a business to open its workspace."
              : undefined
          }
        />
        {hasWorkspaces && (
          <Panel
            as="section"
            className="organizer-picker-businesses"
            aria-label="Businesses you manage"
          >
            <ul role="list">
              {memberships.map((business) => (
                <li key={business.id}>
                  <a
                    className="organizer-picker-row"
                    href={organizerWorkspaceHref(business.id)}
                  >
                    <span aria-hidden="true">
                      <Avatar
                        initials={initialsFromName(business.name)}
                        tone="accent"
                      />
                    </span>
                    <span className="organizer-picker-row-label">
                      <strong>{business.name}</strong>
                      <span>
                        {business.isPublic
                          ? `/o/${business.slug}`
                          : "Private storefront"}
                      </span>
                    </span>
                    <Badge>
                      {business.role === "owner" ? "Owner" : "Admin"}
                    </Badge>
                    <Icon name="chevron" size={18} />
                  </a>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        {draft && (
          <Panel
            as="section"
            className="organizer-picker-draft"
            aria-labelledby="organizer-draft-name"
          >
            <div>
              <Badge tone="warning">Draft</Badge>
              <h2 id="organizer-draft-name">{draft.name}</h2>
              <p>Finish setup to unlock this workspace.</p>
            </div>
            <Button
              ref={setupAction}
              onClick={() => openSetup({ organizerId: draft.id })}
            >
              Finish Setup
            </Button>
          </Panel>
        )}
        {!hasWorkspaces && !draft && (
          <Panel
            as="section"
            className="organizer-picker-empty"
            aria-labelledby="organizer-register"
          >
            <span className="organizer-picker-empty-icon">
              <Icon name="users" size={26} />
            </span>
            <h2 id="organizer-register">Set up your first business</h2>
            <p>
              Save your business name and storefront address to get started.
            </p>
            <Button ref={setupAction} icon="plus" onClick={() => openSetup()}>
              Register as Organizer
            </Button>
          </Panel>
        )}
        {draftUnavailable && !draft && (
          <Toast tone="danger" placement="inline">
            Draft status is unavailable. Reload to check for unfinished setup.
          </Toast>
        )}
        <div className="organizer-picker-actions">
          {hasWorkspaces && !draft && (
            <Button
              ref={setupAction}
              variant="secondary"
              icon="plus"
              onClick={() => openSetup()}
            >
              Create Another Workspace
            </Button>
          )}
          {!hasWorkspaces && (
            <a className="button button-ghost" href="/app/events">
              Continue as Customer
            </a>
          )}
        </div>
      </main>
      {setup && (
        <OrganizerOnboardingDialog
          accountId={accountId}
          {...setup}
          organizerId={
            setup.organizerId ??
            (setup.returningFromPayment ? undefined : draft?.id)
          }
          onSaved={onSaved}
          onClose={closeSetup}
        />
      )}
    </div>
  );
}
