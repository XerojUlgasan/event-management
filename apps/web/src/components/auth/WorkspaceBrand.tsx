import { Brand } from "@event-management/ui";
import { createContext, useContext } from "react";
import type { Organizer } from "@event-management/contracts/organizers";
import { OrganizerIdentity } from "../public/site/OrganizerIdentity";

export const WorkspaceOrganizer = createContext<Organizer | undefined>(
  undefined,
);

export function WorkspaceBrand({
  light,
  platform,
}: {
  light?: boolean;
  platform?: boolean;
}) {
  const organizer = useContext(WorkspaceOrganizer);

  if (platform) return <strong>Gather</strong>;

  if (!organizer) return <Brand light={light} />;

  return (
    <OrganizerIdentity slug={organizer.slug} fallbackName={organizer.name} />
  );
}
