import { sql } from "kysely";
import fixtures from "../../../../../scripts/salikha-fixtures.json" with { type: "json" };
import { hashPassword } from "../../utils/password.js";
import { initialOrganizerId } from "../client.js";
import { refreshSeedDates } from "./refresh-dates.js";
import { seedCalendar } from "./calendar.js";
import { seedBusinessInformation } from "./business-information.js";
import { scenarioId, seedClock, type SeedDb } from "./context.js";
import { seedRolloutCatalog } from "./rollout-catalog.js";
import { seedRolloutInquiry } from "./rollout-inquiries.js";
import { seedSubscription } from "./subscription.js";

const { customerEmails, organizerAdminEmails, platformAdminEmail } = fixtures;

const organizers = [
  {
    id: initialOrganizerId,
    slug: "styled-by-amac",
    name: "Styled by AMAC",
    adminEmail: organizerAdminEmails.amac,
    adminName: "Isabel Navarro",
  },
  {
    id: scenarioId("rollout:organizer:dapithapon"),
    slug: "dapithapon-coastal-events",
    name: "Dapithapon Coastal Events",
    adminEmail: organizerAdminEmails.dapithapon,
    adminName: "Rafael de Vera",
  },
  {
    id: scenarioId("rollout:organizer:luntian"),
    slug: "luntian-studio-events",
    name: "Luntian Studio Events",
    adminEmail: organizerAdminEmails.luntian,
    adminName: "Mika Santos",
  },
];

type Account = {
  email: string;
  display_name: string;
  role: "super_admin" | "admin" | "customer";
};

const customerNames = [
  "Ana Reyes",
  "Luis Bautista",
  "Sam Villanueva",
  "Nina Garcia",
  "Paolo Lim",
  "Tala Cruz",
  "Eli Mendoza",
  "Joy Santiago",
  "Marco Flores",
  "Bea Ramos",
];

async function seedAccount(
  db: SeedDb,
  account: Account,
  createdAt: Date,
  calendarOnly: boolean,
) {
  // The fixture email is part of the stable account ID.
  const id = scenarioId(`rollout:account:${account.email}`);
  const columns = ["id", "email", "role", "display_name"] as const;
  const stored = await db
    .selectFrom("users")
    .select(columns)
    .where("id", "=", id)
    .executeTakeFirst();

  if (stored) {
    if (stored.role !== account.role)
      throw new Error(`Rollout account role has changed: ${account.email}`);

    return { ...stored, inserted: false };
  }

  const password_hash = calendarOnly
    ? null
    : await hashPassword(fixtures.password);

  const inserted = await db
    .insertInto("users")
    .values({
      ...account,
      id,
      password_hash,
      created_at: createdAt,
      updated_at: createdAt,
    })
    .onConflict((conflict) => conflict.doNothing())
    .returning(columns)
    .executeTakeFirst();

  if (!inserted)
    throw new Error(
      `Rollout account email or identity is already in use: ${account.email}`,
    );

  return { ...inserted, inserted: true };
}

export async function seedRollout(db: SeedDb) {
  // Serialize retries before inspecting identities, creating children or uploading.
  await sql`select pg_advisory_xact_lock(hashtextextended('seed:salikha-rollout', 0))`.execute(
    db,
  );

  const now = seedClock();
  // Only the first pass creates missing rows or writes to storage.
  const accounts = await writeRollout(db, now, false);

  if (accounts.existing)
    await refreshSeedDates(db, async () => {
      await writeRollout(db, now, true);
    });

  return accounts.logins;
}

async function writeRollout(db: SeedDb, now: Date, calendarOnly: boolean) {
  let existing = false;
  const createdAt = new Date(`${seedCalendar(now).start}T00:00:00+08:00`);
  const platformAdmin = await seedAccount(
    db,
    {
      email: platformAdminEmail,
      display_name: "SALIKHA Platform Admin",
      role: "super_admin",
    },
    createdAt,
    calendarOnly,
  );
  const admins = [];

  // Check account/organizer collisions before committing any object writes.
  for (const organizer of organizers) {
    const { id, slug, name } = organizer;
    const admin = await seedAccount(
      db,
      {
        email: organizer.adminEmail,
        display_name: organizer.adminName,
        role: "admin",
      },
      createdAt,
      calendarOnly,
    );
    await db
      .insertInto("organizers")
      .values({ id, slug, name, published_at: createdAt })
      .onConflict((conflict) => conflict.doNothing())
      .execute();

    const stored = await db
      .selectFrom("organizers")
      .select("slug")
      .where("id", "=", id)
      .executeTakeFirst();
    const memberships = await db
      .selectFrom("organizer_memberships")
      .select(["organizer_id", "role"])
      .where("user_id", "=", admin.id)
      .execute();
    const assigned =
      memberships.length === 1 &&
      memberships[0].organizer_id === id &&
      memberships[0].role === "admin";

    if (!stored || (stored.slug !== slug && !assigned))
      throw new Error(`Rollout organizer identity is already in use: ${slug}`);

    if (admin.inserted) {
      await db
        .insertInto("organizer_memberships")
        .values({
          organizer_id: id,
          user_id: admin.id,
          role: "admin",
          created_at: createdAt,
        })
        .execute();
    } else if (!assigned) {
      throw new Error(
        `Rollout organizer membership has changed: ${organizer.adminEmail}`,
      );
    }

    if (!admin.inserted) existing = true;

    if (!calendarOnly) await seedSubscription(db, id, now);

    admins.push({ ...admin, organizer: stored.slug });
  }

  const customers = [];

  for (const [index, name] of customerNames.entries()) {
    customers.push(
      await seedAccount(
        db,
        {
          email: customerEmails[index],
          display_name: name,
          role: "customer",
        },
        createdAt,
        calendarOnly,
      ),
    );
  }

  const catalogs = [];

  for (const [index, organizer] of organizers.entries()) {
    const catalog = await seedRolloutCatalog(
      db,
      organizer,
      admins[index].id,
      index,
      now,
      calendarOnly,
    );

    if (!calendarOnly)
      await seedBusinessInformation(
        db,
        organizer.id,
        catalog.profile,
        createdAt,
      );

    catalogs.push(catalog);
  }

  // Before the expansion there was only one inquiry per pair. Add preparation
  // to untouched original bookings once, without restoring later deletions.
  const expanded = await db
    .selectFrom("booking_requests")
    .select("id")
    .where(
      "id",
      "=",
      scenarioId(
        `rollout:inquiry:${organizers[0].id}:${customers[0].id}:repeat`,
      ),
    )
    .executeTakeFirst();

  // Two distinct inquiries for each customer and organizer pair.
  for (
    let index = 0;
    index < customers.length * organizers.length * 2;
    index++
  ) {
    const customer = customers[index % customers.length];
    const organizerIndex = index % organizers.length;
    await seedRolloutInquiry(db, {
      organizerId: organizers[organizerIndex].id,
      adminId: admins[organizerIndex].id,
      customer,
      catalog: catalogs[organizerIndex],
      upgradeOriginal: !expanded,
      calendarOnly,
      index,
      now,
    });
  }

  return {
    existing,
    logins: [
      { email: platformAdmin.email, role: platformAdmin.role },
      ...admins.map(({ email, role, organizer }) => ({
        email,
        role,
        organizer,
      })),
      ...customers.map(({ email, role }) => ({ email, role })),
    ],
  };
}
