import { aiHandoffSchema } from "@event-management/contracts/ai-handoff";
import { sql } from "kysely";

// The private assistant marker and a staff handoff occupy the same column.
export const organizerAssistantVisibility = {
  visibility: "customer_only",
} as const;

const organizerStaffVisibility = { visibility: "organizer_staff" } as const;

export const organizerStaffHandoff = {
  ...organizerStaffVisibility,
  reason: "customer_requested",
  summary: "The customer shared this conversation and asked to talk to staff.",
  pending: true,
} as const;

function handoffVisibility(column: string, marker: { visibility: string }) {
  return sql<boolean>`coalesce(${sql.ref(column)} @> ${sql.lit(JSON.stringify(marker))}::jsonb, false)`;
}

export function organizerAssistantPredicate(column: string) {
  return handoffVisibility(column, organizerAssistantVisibility);
}

export function organizerStaffPredicate(column: string) {
  return handoffVisibility(column, organizerStaffVisibility);
}

export function organizerChatPredicate(column: string) {
  return sql<boolean>`(${organizerAssistantPredicate(column)} or ${organizerStaffPredicate(column)})`;
}

export function isOrganizerAssistantHandoff(value: unknown) {
  return (
    typeof value === "object" &&
    value !== null &&
    "visibility" in value &&
    value.visibility === organizerAssistantVisibility.visibility
  );
}

export function parseAiHandoff(value: unknown) {
  if (isOrganizerStaffHandoff(value)) {
    const { visibility: _visibility, ...handoff } = value;

    return aiHandoffSchema.parse(handoff);
  }

  return value === null || isOrganizerAssistantHandoff(value)
    ? null
    : aiHandoffSchema.parse(value);
}

export function isOrganizerStaffHandoff(
  value: unknown,
): value is typeof organizerStaffVisibility & Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    "visibility" in value &&
    value.visibility === organizerStaffVisibility.visibility
  );
}

export function clearPendingAiHandoff(value: unknown) {
  const handoff = parseAiHandoff(value);

  if (isOrganizerStaffHandoff(value)) return { ...value, pending: false };

  return handoff ? { ...handoff, pending: false } : null;
}
