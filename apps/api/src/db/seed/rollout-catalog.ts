import { CATALOG_COLUMNS } from "@event-management/contracts/catalog";
import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import { businessInformationSchema } from "@event-management/contracts/business-information";
import { catalogSlug } from "@event-management/contracts/catalog-slug";
import type { EventType } from "@event-management/contracts/catalog-filters";
import { sql } from "kysely";
import { canvasServiceIds } from "../../utils/catalog-canvas.js";
import { seedSampleShowcases } from "../seed-showcases.js";
import { seedAssetUpload } from "./asset-upload.js";
import { insertIfNew, scenarioId, type SeedDb } from "./context.js";
import { buildCatalogCanvas, type CatalogCopy } from "./curated-catalog.js";
import { curatedPackages } from "./package-collection.js";
import { curatedServices } from "./service-collection.js";
import { seedVenue } from "./venues.js";

const catalogSelections = [
  {
    tagline: "Garden weddings and family celebrations",
    introduction:
      "A Quezon City styling team for floral ceremonies, open-air receptions, and family gatherings. The team works with venues in Metro Manila and Cavite.",
    city: "Quezon City",
    province: "Metro Manila",
    eventType: "Wedding",
    packages: [
      { ...curatedPackages[1], name: "Hiraya Garden Wedding Reception" },
      { ...curatedPackages[0], name: "Hiraya Family Merienda Reception" },
    ],
    services: [
      { ...curatedServices[7], name: "Hiraya Reception Table Florals" },
      { ...curatedServices[8], name: "Hiraya Floral Portrait Backdrop" },
    ],
    showcaseIndex: 0,
  },
  {
    tagline: "Small celebrations along the Batangas coast",
    introduction:
      "Based in San Juan, Dapithapon plans outdoor dinners and intimate weddings. The team coordinates guest arrival, coastal setup, and a covered alternative for bad weather.",
    city: "San Juan",
    province: "Batangas",
    eventType: "Wedding",
    packages: [
      { ...curatedPackages[9], name: "Dapithapon Sunset Dinner Reception" },
      { ...curatedPackages[0], name: "Dapithapon Family Merienda" },
    ],
    services: [
      { ...curatedServices[4], name: "Dapithapon Acoustic Duo" },
      { ...curatedServices[0], name: "Dapithapon Welcome Grazing Table" },
    ],
    showcaseIndex: 2,
  },
  {
    tagline: "Workshops, launches, and recognition nights",
    introduction:
      "Luntian produces small professional events in Quezon City with straightforward stage setups, room layouts that suit the agenda, and clear transitions between sessions.",
    city: "Quezon City",
    province: "Metro Manila",
    eventType: "Corporate",
    packages: [
      { ...curatedPackages[4], name: "Luntian Team Workshop Day" },
      { ...curatedPackages[8], name: "Luntian Product Launch Reception" },
    ],
    services: [
      { ...curatedServices[6], name: "Luntian Speech and PA Support" },
      { ...curatedServices[9], name: "Luntian Welcome and Wayfinding Signs" },
    ],
    showcaseIndex: 1,
  },
] satisfies readonly {
  tagline: string;
  introduction: string;
  city: string;
  province: string;
  eventType: EventType;
  packages: readonly (CatalogCopy & { price: number; guests: number })[];
  services: readonly (CatalogCopy & {
    rate: number | null;
    fixed: number | null;
    hours: number | null;
  })[];
  showcaseIndex: number;
}[];

export async function seedRolloutCatalog(
  db: SeedDb,
  organizer: { id: string; slug: string; name: string },
  adminId: string,
  index: number,
  now: Date,
) {
  const selection = catalogSelections[index];
  const owner = {
    organizer_id: organizer.id,
    event_type: selection.eventType,
    published_at: now,
    created_at: now,
    updated_at: now,
  };

  const packages = [];
  const newPackages: {
    id: string;
    copy: (typeof selection.packages)[number];
    position: number;
  }[] = [];
  const services = [];

  for (const [position, copy] of selection.packages.entries()) {
    const id = scenarioId(`rollout:package:${organizer.id}:${position}`);
    const inserted = await insertIfNew(db, "packages", {
      ...owner,
      id,
      slug: catalogSlug(copy.name),
      name: copy.name,
      description: copy.description,
      price: copy.price,
      max_guests: copy.guests,
    });

    if (inserted) newPackages.push({ id, copy, position });

    const stored = await db
      .selectFrom("packages")
      .select(["id", "price", "max_guests", "name"])
      .where("id", "=", id)
      .where("organizer_id", "=", organizer.id)
      .where("package_type", "=", "catalog")
      .executeTakeFirstOrThrow();
    packages.push(stored);
  }

  for (const [position, copy] of selection.services.entries()) {
    const id = scenarioId(`rollout:service:${organizer.id}:${position}`);
    const inserted = await insertIfNew(db, "services", {
      ...owner,
      id,
      slug: catalogSlug(copy.name),
      name: copy.name,
      description: copy.description,
      fixed_price_pesos: copy.fixed,
      hourly_rate_pesos: copy.rate,
      included_hours: copy.hours,
      pricing_mode:
        copy.fixed !== null || copy.rate !== null ? "base_excess" : "fixed",
      base_price_minor: BigInt((copy.fixed ?? copy.rate ?? 0) * 100),
      included_minutes: copy.hours === null ? null : copy.hours * 60,
      extra_hour_rate_minor:
        copy.rate === null ? null : BigInt(copy.rate * 100),
    });

    if (inserted)
      await addCanvas(db, "service", id, organizer.id, adminId, copy, position);

    services.push(
      await db
        .selectFrom("services")
        .selectAll()
        .where("id", "=", id)
        .where("organizer_id", "=", organizer.id)
        .executeTakeFirstOrThrow(),
    );
  }

  for (const { id, copy, position } of newPackages)
    await addCanvas(
      db,
      "package",
      id,
      organizer.id,
      adminId,
      copy,
      position,
      services[0].id,
    );

  const storedPackage = await db
    .selectFrom("packages")
    .selectAll()
    .where("id", "=", packages[0].id)
    .where("organizer_id", "=", organizer.id)
    .where("package_type", "=", "catalog")
    .executeTakeFirstOrThrow();
  const includedServiceIds = canvasServiceIds(
    storedSectionsSchema.parse(storedPackage.canvas),
  );
  const venue = await seedVenue(db, {
    organizerId: organizer.id,
    now,
    venueIndex: index,
  });
  await seedSampleShowcases(db, {
    organizerId: organizer.id,
    sampleIndex: selection.showcaseIndex,
    adminId,
  });

  const location = `${selection.city}, ${selection.province}`;

  return {
    package: storedPackage,
    includedServiceIds,
    eventType: selection.eventType,
    venue,
    services,
    profile: businessInformationSchema.parse({
      about: {
        name: organizer.name,
        tagline: selection.tagline,
        introduction: selection.introduction,
        description:
          "Sample business profile. Catalog and showcase photography is illustrative.",
        languages: "Filipino and English",
      },
      contact: {
        email: `hello@${organizer.slug}.example.test`,
        preferredContactMethod: "Send an inquiry through Messages.",
      },
      location: {
        city: selection.city,
        province: selection.province,
        serviceAreas: location,
      },
      hours: {
        timeZone: "Asia/Manila",
        supportHours: "Tuesday to Saturday, 10 AM to 6 PM",
      },
      inquiries: {
        eventTypes: selection.tagline,
        mainServices: selection.services
          .map((service) => service.name)
          .join(", "),
        requiredInformation:
          "Share your preferred event date, estimated guest count, and location.",
        inquiryProcess:
          "Choose a package or describe your event in a booking inquiry.",
        quotationProcess:
          "Review the team's quotation in the conversation linked to your inquiry.",
        dateAvailability:
          "The team reviews your preferred dates after you submit an inquiry.",
      },
    }),
  };
}

async function addCanvas(
  db: SeedDb,
  kind: "package" | "service",
  id: string,
  organizerId: string,
  adminId: string,
  copy: CatalogCopy,
  index: number,
  includedServiceId?: string,
) {
  const mediaIds = [];

  for (const { file } of copy.images)
    mediaIds.push(
      await seedAssetUpload(
        db,
        {
          file,
          id: scenarioId(`rollout:catalog-photo:${id}:${file}`),
          organizerId,
          createdBy: adminId,
        },
        { kind, id },
      ),
    );

  const sections = buildCatalogCanvas(
    copy,
    mediaIds,
    (part) => scenarioId(`rollout:canvas:${id}:${part}`),
    {
      index,
      title: kind === "package" ? "About this package" : "About this service",
    },
  );

  if (includedServiceId) {
    sections.push({
      id: scenarioId(`rollout:canvas:${id}:included-services`),
      title: "Included service",
      columns: CATALOG_COLUMNS,
      widgets: [
        {
          id: scenarioId(`rollout:canvas:${id}:included-service`),
          type: "service",
          x: 0,
          y: 0,
          w: 12,
          h: 3,
          mediaId: null,
          markdown: "",
          alt: "",
          caption: "",
          autoplay: false,
          serviceId: includedServiceId,
        },
      ],
    });
  }

  await db
    .updateTable(kind === "package" ? "packages" : "services")
    .set({
      canvas: sql`${JSON.stringify(sections)}::jsonb`,
      thumbnail_media_id: mediaIds[0],
    })
    .where("id", "=", id)
    .where("organizer_id", "=", organizerId)
    .execute();
}
