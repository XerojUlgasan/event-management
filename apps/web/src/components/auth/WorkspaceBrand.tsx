import { Brand } from "@event-management/ui";
import { createContext, useContext, type ComponentType } from "react";
import type { Organizer } from "@event-management/contracts/organizers";

export const WorkspaceOrganizer = createContext<Organizer | undefined>(
  undefined,
);

// The organizer storefront supplies this shared brand reader when integrated.
const identities = import.meta.glob<{
  OrganizerIdentity: ComponentType<{ slug: string; fallbackName?: string }>;
}>("../public/site/OrganizerIdentity.tsx", { eager: true });

const OrganizerIdentity =
  identities["../public/site/OrganizerIdentity.tsx"]?.OrganizerIdentity;

export function WorkspaceBrand({ light }: { light?: boolean }) {
  const organizer = useContext(WorkspaceOrganizer);

  if (!organizer) return <Brand light={light} />;

  return OrganizerIdentity ? (
    <OrganizerIdentity slug={organizer.slug} fallbackName={organizer.name} />
  ) : (
    <span className="organizer-identity">{organizer.name}</span>
  );
}
