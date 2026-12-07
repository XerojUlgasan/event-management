import { aiHandoffSchema } from "@event-management/contracts/ai-handoff";
import { sql } from "kysely";

// The private assistant marker and a staff handoff occupy the same column.
export const organizerAssistantVisibility = {
  visibility: "customer_only",
} as const;

export function organizerAssistantPredicate(column: string) {
  return sql<boolean>`coalesce(${sql.ref(column)} @> ${sql.lit(JSON.stringify(organizerAssistantVisibility))}::jsonb, false)`;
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
  return value === null || isOrganizerAssistantHandoff(value)
    ? null
    : aiHandoffSchema.parse(value);
}

export function clearPendingAiHandoff(value: unknown) {
  const handoff = parseAiHandoff(value);

  return handoff ? { ...handoff, pending: false } : null;
}
