import { useEffect, useState } from "react";
import { Button, Icon } from "@event-management/ui";
import type { Organizer } from "@event-management/contracts/organizers";
import { getAccountOrganizers } from "../../lib/data/account/organizers";
import { organizerPath } from "../../lib/services/organizers/branding";
import { useOrganizerBrand } from "../../lib/services/organizers/use-organizer-brand";

type Result = { kind: "ready"; organizers: Organizer[] } | { kind: "error" };

function WorkspaceLink({ organizer }: { organizer: Organizer }) {
  const { name } = useOrganizerBrand(organizer.slug, organizer.name);

  return (
    <li>
      <a
        className="button button-secondary"
        href={organizerPath(organizer.slug, "/app")}
      >
        {name} <Icon name="arrow" size={16} />
      </a>
    </li>
  );
}

export function AccountWorkspaces() {
  const [result, setResult] = useState<Result>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;

    void getAccountOrganizers()
      .then(({ organizers }) => {
        if (active) setResult({ kind: "ready", organizers });
      })
      .catch(() => {
        if (active) setResult({ kind: "error" });
      });

    return () => {
      active = false;
    };
  }, [attempt]);

  if (!result) return null;

  if (result.kind === "error")
    return (
      <div className="gather-workspaces gather-surface gather-stack">
        <p role="alert">We couldn’t check for organizer workspaces.</p>
        <Button
          variant="secondary"
          onClick={() => {
            setResult(undefined);
            setAttempt((count) => count + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );

  if (!result.organizers.length) return null;

  return (
    <section className="gather-workspaces" aria-labelledby="gather-workspaces">
      <h2 className="gather-section-heading" id="gather-workspaces">
        Organizer workspaces
      </h2>
      <ul className="gather-account-actions">
        {result.organizers.map((organizer) => (
          <WorkspaceLink key={organizer.slug} organizer={organizer} />
        ))}
      </ul>
    </section>
  );
}
