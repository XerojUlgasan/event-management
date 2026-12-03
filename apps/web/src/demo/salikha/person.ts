export type DemoPersonId = "visitor" | "organizer";

export type DemoWorkspaceOwnerId = DemoPersonId | `account:${string}`;

export const demoPeople: { id: DemoPersonId; label: string }[] = [
  { id: "visitor", label: "New demo person" },
  { id: "organizer", label: "Returning demo organizer" },
];
