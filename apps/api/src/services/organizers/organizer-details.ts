import { publiclyVisibleOrganizer } from "../../data/organizer-subscriptions/subscription-expiry.js";
import {
  organizerDetailsSchema,
  type OrganizerDetailsSave,
} from "@event-management/contracts/organizer-details";
import { sql, type Kysely } from "kysely";
import type { DB, Json } from "../../db/types.js";

function object(
  value: Json | null | undefined,
): Record<string, Json | undefined> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
}

function details(
  name: string,
  information: Json | null | undefined,
  publishedOnly: boolean,
) {
  const profile = object(information);
  const saved = organizerDetailsSchema.safeParse({
    ...object(profile.organizerDetails),
    name,
  });

  if (saved.success && profile.organizerDetails) return saved.data;

  if (publishedOnly) return organizerDetailsSchema.parse({ name });

  // Prefill compatible values for the organizer to review before publishing
  // them through this form. Office visit fields require explicit entry.
  const about = object(profile.about);
  const location = object(profile.location);
  const contact = object(profile.contact);
  const hours = object(profile.hours);
  const inquiries = object(profile.inquiries);
  const fields = organizerDetailsSchema.shape;

  const contacts = [
    { type: "email", value: contact.email },
    { type: "phone", value: contact.phone },
    { type: "url", value: contact.messenger },
    { type: "url", value: contact.whatsapp },
  ].flatMap((candidate) => {
    const result = fields.primaryContact.safeParse(candidate);

    return result.data ? [result.data] : [];
  });

  return organizerDetailsSchema.parse({
    name,
    introduction:
      fields.introduction.safeParse(about.introduction).data ||
      fields.introduction.safeParse(about.description).data,
    serviceArea: fields.serviceArea.safeParse(location.serviceAreas).data,
    outOfTownGuidance: fields.outOfTownGuidance.safeParse(
      location.outOfTownAvailability,
    ).data,
    primaryContact: contacts[0],
    backupContact: contacts[1],
    inquiryHours: fields.inquiryHours.safeParse(hours.supportHours).data,
    replyTime: fields.replyTime.safeParse(inquiries.typicalResponseTime).data,
  });
}

function version(xmin: string, updatedAt: Date | null) {
  return JSON.stringify([xmin, updatedAt?.toISOString() ?? null]);
}

export async function readOrganizerDetails(
  db: Kysely<DB>,
  slug: string,
  publishedOnly = false,
) {
  const row = await db
    .selectFrom("organizers as o")
    .leftJoin("business_information as b", (join) =>
      join.onRef("b.organizer_id", "=", "o.id").on("b.id", "=", 1),
    )
    .select([
      "o.name",
      "b.information",
      "b.updated_at",
      sql<string>`o.xmin::text`.as("revision"),
    ])
    .where("o.slug", "=", slug)
    .$if(publishedOnly, (query) => query.where(publiclyVisibleOrganizer("o")))
    .executeTakeFirst();

  return (
    row && {
      details: details(row.name, row.information, publishedOnly),
      version: version(row.revision, row.updated_at),
    }
  );
}

export async function saveOrganizerDetails(
  db: Kysely<DB>,
  organizerId: string,
  input: OrganizerDetailsSave,
) {
  return db.transaction().execute(async (trx) => {
    // The organizer row serializes creation even when no profile row exists.
    const organizer = await trx
      .selectFrom("organizers as o")
      .select(["o.name", sql<string>`o.xmin::text`.as("revision")])
      .where("o.id", "=", organizerId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const current = await trx
      .selectFrom("business_information")
      .select(["information", "updated_at"])
      .where("organizer_id", "=", organizerId)
      .where("id", "=", 1)
      .forUpdate()
      .executeTakeFirst();

    if (
      version(organizer.revision, current?.updated_at ?? null) !==
      input.expectedVersion
    )
      return null;

    const { name, ...storedDetails } = input.details;
    const updatedAt = new Date(
      Math.max(Date.now(), (current?.updated_at.getTime() ?? 0) + 1),
    );
    const information = {
      ...object(current?.information),
      organizerDetails: storedDetails,
    };

    if (current) {
      await trx
        .updateTable("business_information")
        .set({ information, updated_at: updatedAt })
        .where("organizer_id", "=", organizerId)
        .where("id", "=", 1)
        .execute();
    } else {
      const inserted = await trx
        .insertInto("business_information")
        .values({
          organizer_id: organizerId,
          id: 1,
          information,
          updated_at: updatedAt,
        })
        .onConflict((conflict) =>
          conflict.columns(["organizer_id", "id"]).doNothing(),
        )
        .returning("id")
        .executeTakeFirst();

      if (!inserted) return null;
    }

    const updated = await trx
      .updateTable("organizers")
      .set({ name })
      .where("id", "=", organizerId)
      .returning(sql<string>`xmin::text`.as("revision"))
      .executeTakeFirstOrThrow();

    return {
      details: input.details,
      version: version(updated.revision, updatedAt),
    };
  });
}
