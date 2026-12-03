import type { DemoOrganizer } from "../../../demo/salikha/organizers";
import type {
  DemoPersonId,
  DemoWorkspaceOwnerId,
} from "../../../demo/salikha/person";
import { config } from "../../../env";
import {
  organizerWorkspaceHref,
  organizerWorkspacesPath,
} from "../../navigation/salikha-routes";
import { getDemoOrganizers, subscribeDemoOrganizers } from "./organizers";

export function demoAccountOwnerId(profileId: string): DemoWorkspaceOwnerId {
  return `account:${profileId}`;
}

const personKey = "salikha.demo.person.v1";
const personEvent = "salikha:demo-person-changed";

const seedIds = new Set(["styled-by-amac", "luna-events", "haraya-gatherings"]);

export function getDemoPersonId(): DemoPersonId {
  if (typeof window === "undefined") return "visitor";

  try {
    return window.localStorage.getItem(personKey) === "organizer"
      ? "organizer"
      : "visitor";
  } catch {
    return "visitor";
  }
}

export function setDemoPersonId(id: DemoPersonId): void {
  window.localStorage.setItem(personKey, id);
  window.dispatchEvent(new Event(personEvent));
}

export function getManagedDemoOrganizers(
  person: DemoWorkspaceOwnerId = getDemoPersonId(),
  organizers: DemoOrganizer[] = getDemoOrganizers(),
  previewAmacOwnerId = config.PUBLIC_DEMO_AMAC_OWNER_ID,
): DemoOrganizer[] {
  return organizers.filter((organizer) => {
    if (organizer.ownerId) return organizer.ownerId === person;

    if (
      organizer.id === "styled-by-amac" &&
      previewAmacOwnerId &&
      person === demoAccountOwnerId(previewAmacOwnerId)
    )
      return true;

    return person === (seedIds.has(organizer.id) ? "organizer" : "visitor");
  });
}

export function demoBusinessHref(
  organizers: DemoOrganizer[],
  ownerId: DemoWorkspaceOwnerId = getDemoPersonId(),
): string {
  const account = ownerId.startsWith("account:");

  if (!organizers.length)
    return account ? "/organizers/start?account=1" : "/organizers/start";

  if (organizers.length === 1) return organizerWorkspaceHref(organizers[0].id);

  return account
    ? `${organizerWorkspacesPath}?account=1`
    : organizerWorkspacesPath;
}

export function getDemoBusinessHref(
  ownerId: DemoWorkspaceOwnerId = getDemoPersonId(),
): string {
  return demoBusinessHref(getManagedDemoOrganizers(ownerId), ownerId);
}

export function subscribeDemoPerson(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};

  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === personKey) listener();
  };

  window.addEventListener(personEvent, listener);
  window.addEventListener("storage", onStorage);
  const unsubscribe = subscribeDemoOrganizers(listener);

  return () => {
    window.removeEventListener(personEvent, listener);
    window.removeEventListener("storage", onStorage);
    unsubscribe();
  };
}
