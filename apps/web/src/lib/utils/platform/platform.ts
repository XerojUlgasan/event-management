export const platformName = "Gather";

export const organizerPlans = {
  studio: "Studio",
  team: "Team",
} as const;

export type OrganizerPlan = keyof typeof organizerPlans;

export function organizerPlan(value: string | null): OrganizerPlan {
  return value === "team" ? "team" : "studio";
}

export function platformLoginHref(next = "/main", register = false) {
  const query = new URLSearchParams({ next });

  if (register) query.set("mode", "register");

  return `/login?${query}`;
}
