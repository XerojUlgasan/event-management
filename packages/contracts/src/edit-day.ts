import { z } from "zod";
import { customerVenueSchema } from "./booking-draft.js";
import { eventDayPlanSchema } from "./event-day-plan.js";

const id = z.uuid();

const instant = z.iso.datetime({ offset: true });

const addon = z.strictObject({
  addonId: z.string(),
  name: z.string(),
  quantity: z.int().positive(),
});

const selection = z.strictObject({
  id,
  versionId: id.nullable(),
  name: z.string(),
});

const service = z.strictObject({
  serviceId: id,
  versionId: id.nullable(),
  name: z.string(),
  requestedHours: z.number().positive().nullable(),
  requestedPax: z.int().positive().nullable(),
  notes: z.string().nullable(),
  addons: z.array(addon),
});

const unique = <T>(items: T[], key: (item: T) => string) =>
  new Set(items.map(key)).size === items.length;

const addons = z
  .array(addon)
  .refine((items) => unique(items, (item) => item.addonId), "Duplicate add-on");

export const editDaySnapshotSchema = z.strictObject({
  date: z.iso.date(),
  startsAt: instant.nullable(),
  endsAt: instant.nullable(),
  guestCount: z.int().positive().nullable(),
  setup: z.string().nullable(),
  notes: z.string().nullable(),
  package: selection.extend({ addons }).nullable(),
  venue: z.strictObject({
    kind: z
      .enum([
        "included",
        "separate",
        "none",
        "customer_provided",
        "help_requested",
      ])
      .nullable(),
    id: id.nullable(),
    versionId: id.nullable(),
    name: z.string().nullable(),
    customerVenue: customerVenueSchema.nullable(),
    minutes: z.int().nonnegative().nullable(),
  }),
  services: z
    .array(service.extend({ addons }))
    .refine(
      (items) => unique(items, (item) => item.serviceId),
      "Duplicate service",
    ),
});

export const editDayInputSchema = z.strictObject({
  kind: z.literal("edit_day"),
  expectedUpdatedAt: instant,
  payload: z.strictObject({ day: eventDayPlanSchema }),
});

export type EditDayInput = z.input<typeof editDayInputSchema>;

export type EditDaySnapshot = z.infer<typeof editDaySnapshotSchema>;

export type EditDayChange = { field: string; before: unknown; after: unknown };

/** Compare customer-visible values by stable selection IDs, independent of order. */
export function getEditDayChanges(
  before: EditDaySnapshot,
  after: EditDaySnapshot,
): EditDayChange[] {
  const changes: EditDayChange[] = [];

  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);

    if (value !== null && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, item]) => [key, canonical(item)]),
      );

    return value;
  };

  const add = (field: string, a: unknown, b: unknown) => {
    if (JSON.stringify(canonical(a)) !== JSON.stringify(canonical(b)))
      changes.push({ field, before: a, after: b });
  };

  const time = (value: string | null) =>
    value === null ? null : new Date(value).toISOString();

  for (const field of ["date", "guestCount", "setup", "notes"] as const)
    add(field, before[field], after[field]);

  for (const field of ["startsAt", "endsAt"] as const)
    if (time(before[field]) !== time(after[field]))
      add(field, before[field], after[field]);

  const compareAddons = (
    prefix: string,
    a: z.infer<typeof addon>[],
    b: z.infer<typeof addon>[],
  ) => {
    const left = new Map(a.map((item) => [item.addonId, item]));

    const right = new Map(b.map((item) => [item.addonId, item]));

    for (const key of [...new Set([...left.keys(), ...right.keys()])].sort())
      add(`${prefix}.${key}`, left.get(key) ?? null, right.get(key) ?? null);
  };

  const packageInfo = (value: EditDaySnapshot["package"]) =>
    value && { id: value.id, versionId: value.versionId, name: value.name };

  add("package", packageInfo(before.package), packageInfo(after.package));
  compareAddons(
    "package.addons",
    before.package?.addons ?? [],
    after.package?.addons ?? [],
  );
  add("venue", before.venue, after.venue);

  const left = new Map(before.services.map((item) => [item.serviceId, item]));

  const right = new Map(after.services.map((item) => [item.serviceId, item]));

  for (const key of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const a = left.get(key);
    const b = right.get(key);
    const prefix = `services.${key}`;

    if (!a || !b) {
      add(prefix, a ?? null, b ?? null);
      continue;
    }

    for (const field of [
      "name",
      "versionId",
      "requestedHours",
      "requestedPax",
      "notes",
    ] as const)
      add(`${prefix}.${field}`, a[field], b[field]);

    compareAddons(`${prefix}.addons`, a.addons, b.addons);
  }

  return changes;
}
