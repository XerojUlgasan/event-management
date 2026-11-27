import "dotenv/config";
import { config } from "../env.js";
import { hashPassword } from "../utils/password.js";
import { databaseUrl } from "./config.js";
import { db } from "./client.js";
import { insertIfNew, scenarioId } from "./seed/context.js";

if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required");

const url = new URL(databaseUrl);

const password = config.GATHER_DEMO_PASSWORD;

if (
  !process.argv.includes("--isolated-local") ||
  !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
  !url.port ||
  ["5432", "54322", "6543"].includes(url.port) ||
  config.NODE_ENV === "production"
)
  throw new Error(
    "Use --isolated-local with a dedicated loopback PostgreSQL port",
  );

if (!password || password.length < 12) {
  throw new Error(
    "Set GATHER_DEMO_PASSWORD to a synthetic password of at least 12 characters",
  );
}

const organizers = [
  {
    slug: "amac",
    name: "Styled by AMAC",
    image: "/images/catalog-greenery.jpg",
    packageDescription:
      "An intimate celebration with garden florals, layered linens, and a reception dressed in soft olive and ivory.",
    serviceName: "Botanical Table Styling",
    serviceDescription:
      "Seasonal greens and textured place settings designed around your venue and guest count.",
    price: 54000,
  },
  {
    slug: "luna",
    name: "Luna Events Studio",
    image: "/images/catalog-coastal.jpg",
    packageDescription:
      "A candlelit coastal reception with soft draping, a blue-grey palette, and room for dinner and dancing.",
    serviceName: "Candlelight Reception Styling",
    serviceDescription:
      "Layered lighting and understated table details for an evening by the water.",
    price: 68000,
  },
] as const;

const passwordHash = await hashPassword(password);

try {
  await db.transaction().execute(async (trx) => {
    await insertIfNew(trx, "users", {
      id: scenarioId("gather:shared-customer"),
      email: "customer@gather.test",
      display_name: "Jamie Reyes",
      role: "customer",
      password_hash: passwordHash,
    });

    for (const organizer of organizers) {
      const organizerId = scenarioId(`gather:organizer:${organizer.slug}`);
      const adminId = scenarioId(`gather:admin:${organizer.slug}`);
      const mediaId = scenarioId(`gather:media:${organizer.slug}`);

      await insertIfNew(trx, "organizers", {
        id: organizerId,
        slug: organizer.slug,
        name: organizer.name,
      });
      await insertIfNew(trx, "users", {
        id: adminId,
        email: `admin@${organizer.slug}.gather.test`,
        display_name: `${organizer.name} Admin`,
        role: "customer",
        password_hash: passwordHash,
      });
      await trx
        .insertInto("organizer_memberships")
        .values({ organizer_id: organizerId, user_id: adminId, role: "admin" })
        .onConflict((conflict) => conflict.doNothing())
        .execute();

      await insertIfNew(trx, "media_assets", {
        id: mediaId,
        organizer_id: organizerId,
        kind: "image",
        source: "sample",
        url: organizer.image,
      });
      await insertIfNew(trx, "packages", {
        id: scenarioId(`gather:package:${organizer.slug}`),
        organizer_id: organizerId,
        name: "Signature Celebration",
        slug: "signature-celebration",
        description: organizer.packageDescription,
        max_guests: 80,
        price: organizer.price,
        thumbnail_media_id: mediaId,
      });
      await insertIfNew(trx, "services", {
        id: scenarioId(`gather:service:${organizer.slug}`),
        organizer_id: organizerId,
        name: organizer.serviceName,
        slug: "reception-styling",
        description: organizer.serviceDescription,
        fixed_price_pesos: 12000,
        included_hours: 4,
        hourly_rate_pesos: 3000,
        thumbnail_media_id: mediaId,
      });
      await trx
        .insertInto("business_information")
        .values({
          organizer_id: organizerId,
          id: 1,
          information: {
            about: {
              name: organizer.name,
              tagline: organizer.serviceDescription,
            },
            contact: { email: `hello@${organizer.slug}.gather.test` },
          },
        })
        .onConflict((conflict) => conflict.doNothing())
        .execute();
    }
  });

  console.log("Organizer demo fixtures are ready for AMAC and Luna.");
} finally {
  await db.destroy();
}
