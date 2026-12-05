import { sql } from "kysely";
import fixtures from "../../../../../scripts/salikha-fixtures.json" with { type: "json" };
import { hashPassword } from "../../utils/password.js";
import { initialOrganizerId } from "../client.js";
import { seedAgentSettings } from "./agent-settings.js";
import { seedBusinessInformation } from "./business-information.js";
import { scenarioId, seedClock, type SeedDb } from "./context.js";
import { seedRolloutCatalog } from "./rollout-catalog.js";
import { seedRolloutInquiry } from "./rollout-inquiries.js";

const { customerEmails, organizerAdminEmails, platformAdminEmail } = fixtures;

const organizers = [
  {
    id: initialOrganizerId,
    slug: "styled-by-amac",
    name: "Styled by AMAC",
    adminEmail: organizerAdminEmails.amac,
    legacyAdminEmail: "amac-admin@salikha.example.test",
    adminName: "Isabel Navarro",
  },
  {
    id: scenarioId("rollout:organizer:dapithapon"),
    slug: "dapithapon-coastal-events",
    name: "Dapithapon Coastal Events",
    adminEmail: organizerAdminEmails.dapithapon,
    legacyAdminEmail: "dapithapon-admin@salikha.example.test",
    adminName: "Rafael de Vera",
  },
  {
    id: scenarioId("rollout:organizer:luntian"),
    slug: "luntian-studio-events",
    name: "Luntian Studio Events",
    adminEmail: organizerAdminEmails.luntian,
    legacyAdminEmail: "luntian-admin@salikha.example.test",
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

async function seedAccount(db: SeedDb, account: Account, legacyEmail: string) {
  // The original email is part of the stable ID referenced by fixture data.
  const id = scenarioId(`rollout:account:${legacyEmail}`);
  const columns = ["id", "email", "role", "display_name"] as const;
  const stored = await db
    .selectFrom("users")
    .select(columns)
    .where("id", "=", id)
    .executeTakeFirst();

  if (stored) {
    if (stored.role !== account.role)
      throw new Error(`Rollout account role has changed: ${account.email}`);

    if (stored.email !== legacyEmail) return { ...stored, inserted: false };

    // Upgrade only untouched legacy addresses. The unique email indexes
    // reject collisions and the seed transaction rolls back.
    const updated = await db
      .updateTable("users")
      .set({
        email: account.email,
        password_hash: await hashPassword(fixtures.password),
      })
      .where("id", "=", id)
      .where("email", "=", legacyEmail)
      .where("role", "=", account.role)
      .returning(columns)
      .executeTakeFirstOrThrow();

    return { ...updated, inserted: false };
  }

  const password_hash = await hashPassword(fixtures.password);

  const inserted = await db
    .insertInto("users")
    .values({ ...account, id, password_hash })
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

  const platformAdmin = await seedAccount(
    db,
    {
      email: platformAdminEmail,
      display_name: "SALIKHA Platform Admin",
      role: "super_admin",
    },
    "super-admin@salikha.example.test",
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
      organizer.legacyAdminEmail,
    );
    await db
      .insertInto("organizers")
      .values({ id, slug, name, published_at: new Date() })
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
        .values({ organizer_id: id, user_id: admin.id, role: "admin" })
        .execute();
    } else if (!assigned) {
      throw new Error(
        `Rollout organizer membership has changed: ${organizer.adminEmail}`,
      );
    }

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
        `customer${String(index + 1).padStart(2, "0")}@salikha.example.test`,
      ),
    );
  }

  const now = seedClock();
  const catalogs = [];

  for (const [index, organizer] of organizers.entries()) {
    const catalog = await seedRolloutCatalog(
      db,
      organizer,
      admins[index].id,
      index,
      now,
    );
    await seedBusinessInformation(db, organizer.id, catalog.profile);
    await seedAgentSettings(db, organizer.id, `${organizer.name} Assistant`);
    catalogs.push(catalog);
  }

  // Ana has inquiries with two organizers, which makes cross-tenant checks observable.
  for (const [index, customer] of [...customers, customers[0]].entries()) {
    const organizerIndex = index % organizers.length;
    await seedRolloutInquiry(db, {
      organizerId: organizers[organizerIndex].id,
      adminId: admins[organizerIndex].id,
      customer,
      catalog: catalogs[organizerIndex],
      index,
      now,
    });
  }

  return [
    { email: platformAdmin.email, role: platformAdmin.role },
    ...admins.map(({ email, role, organizer }) => ({ email, role, organizer })),
    ...customers.map(({ email, role }) => ({ email, role })),
  ];
}
