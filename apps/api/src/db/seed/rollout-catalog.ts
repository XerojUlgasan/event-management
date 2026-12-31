import { currentCatalog } from "../../data/catalog/catalog-version.js";
import { businessInformationSchema } from "@event-management/contracts/business-information";
import { catalogSlug } from "@event-management/contracts/catalog-slug";
import type { EventType } from "@event-management/contracts/catalog-filters";
import { sql } from "kysely";
import {
  packageAddonsInputSchema,
  packageContentsSchema,
} from "@event-management/contracts/catalog-service-terms";
import type { JsonValue } from "../types.js";
import { seedSampleShowcases } from "../seed-showcases.js";
import { seedAssetUpload } from "./asset-upload.js";
import { insertIfNew, scenarioId, type SeedDb } from "./context.js";
import type { CatalogCopy } from "./curated-catalog.js";
import { curatedPackages } from "./package-collection.js";
import { curatedServices } from "./service-collection.js";
import { seedCalendar } from "./calendar.js";
import { catalogExamples } from "./catalog-examples.js";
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
      {
        ...curatedPackages[1],
        name: "Hiraya Garden Wedding Reception",
        price: 148000,
        guests: 50,
      },
      { ...curatedPackages[0], name: "Hiraya Family Merienda Reception" },
    ],
    services: [
      {
        ...curatedServices[7],
        name: "Hiraya Photo Booth",
        basePriceMinor: 400000,
        includedMinutes: 120,
        extraHourRateMinor: 150000,
      },
      {
        ...curatedServices[8],
        name: "Hiraya Catering",
        basePriceMinor: 2500000,
        includedMinutes: null,
        extraHourRateMinor: null,
      },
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
    /** Hourly services charge the base price for each hour. */
    rateUnit?: "hour";
    basePriceMinor: number;
    includedMinutes: number | null;
    extraHourRateMinor: number | null;
  })[];
  showcaseIndex: number;
}[];

const checkedSeedTerms = {
  use_standalone_config: true,
  pricing_mode: null,
  rate_unit: null,
  base_price_minor: null,
  included_pax: null,
  included_minutes: null,
  allow_extra_guests: false,
  extra_pax_rate_minor: null,
  allow_extra_hours: false,
  extra_hour_rate_minor: null,
};

/** Own settings that copy the service, with an optional larger included time. */
function ownSeedTerms(
  service: {
    pricing_mode: "fixed" | "base_excess" | "rate";
    rate_unit: string | null;
    base_price_minor: string;
    included_pax: number | null;
    included_minutes: number | null;
    extra_pax_rate_minor: string | null;
    extra_hour_rate_minor: string | null;
  },
  featured: boolean,
) {
  const terms = {
    ...checkedSeedTerms,
    use_standalone_config: false,
    pricing_mode: "base_excess" as const,
    base_price_minor: "0",
  };

  if (service.pricing_mode === "rate") {
    const guests = service.rate_unit === "pax";

    return {
      ...terms,
      extra_pax_rate_minor: guests ? service.base_price_minor : null,
      extra_hour_rate_minor: guests ? null : service.base_price_minor,
      included_pax: guests ? 50 : null,
      included_minutes: guests ? null : 120,
      allow_extra_guests: guests,
      allow_extra_hours: !guests,
    };
  }

  if (service.pricing_mode === "fixed") return terms;

  const includedPax = featured ? 50 : service.included_pax;
  const includedMinutes = featured ? 180 : service.included_minutes;
  const pax = includedPax === null ? null : service.extra_pax_rate_minor;
  const hour =
    includedMinutes === null
      ? null
      : featured
        ? 120000n
        : service.extra_hour_rate_minor;

  return {
    ...terms,
    included_pax: includedPax,
    included_minutes: includedMinutes,
    allow_extra_guests: pax !== null,
    extra_pax_rate_minor: pax,
    allow_extra_hours: hour !== null,
    extra_hour_rate_minor: hour,
  };
}

export async function seedRolloutCatalog(
  db: SeedDb,
  organizer: { id: string; slug: string; name: string },
  adminId: string,
  index: number,
  now: Date,
  calendarOnly: boolean,
) {
  const examples = catalogExamples(index);
  const selection = catalogSelections[index];
  const published = new Date(`${seedCalendar(now).start}T00:00:00+08:00`);

  const publishedAt = (version: number) =>
    new Date(published.getTime() + (version - 1) * 3600000);

  const owner = {
    organizer_id: organizer.id,
    created_at: published,
    updated_at: published,
  };

  const services = [];

  const serviceCopies = [
    ...selection.services.map((copy) => ({
      ...copy,
      eventType: selection.eventType,
    })),
    ...examples.services,
  ];

  for (const [position, copy] of serviceCopies.entries()) {
    const id = scenarioId(`rollout:service:${organizer.id}:${position}`);
    const version = position >= 2 && position < 7 ? 2 : 1;
    const versionId = scenarioId(`catalog:v${version}:${id}`);
    const inserted = await insertIfNew(db, "services", {
      ...owner,
      id,
      slug: catalogSlug(copy.name),
      current_version_id: versionId,
    });

    if (inserted) {
      for (let v = 1; v <= version; v++)
        await db
          .insertInto("service_versions")
          .values({
            id: scenarioId(`catalog:v${v}:${id}`),
            service_id: id,
            organizer_id: organizer.id,
            version_no: v,
            published_at: publishedAt(v),
            created_at: publishedAt(v),
            event_type: copy.eventType,
            name: copy.name,
            description: copy.description,
            pricing_mode: copy.rateUnit ? "rate" : "base_excess",
            rate_unit: copy.rateUnit ?? null,
            base_price_minor: BigInt(
              copy.basePriceMinor - (version - v) * 10000,
            ),
            included_pax:
              index === 0 && position < 2 ? (position === 0 ? 30 : 50) : null,
            extra_pax_rate_minor:
              index === 0 && position < 2
                ? BigInt(position === 0 ? 5000 : 50000)
                : null,
            included_minutes: copy.includedMinutes,
            extra_hour_rate_minor:
              copy.extraHourRateMinor === null
                ? null
                : BigInt(copy.extraHourRateMinor),
          })
          .execute();

      await addPhotos(
        db,
        "service",
        id,
        organizer.id,
        adminId,
        copy,
        published,
        calendarOnly,
      );
    }

    services.push(
      await db
        .selectFrom(currentCatalog("services", "services"))
        .selectAll()
        .where("id", "=", id)
        .where("organizer_id", "=", organizer.id)
        .executeTakeFirstOrThrow(),
    );
  }

  const venue = await seedVenue(db, {
    organizerId: organizer.id,
    now: published,
    venueIndex: index,
    calendarOnly,
  });
  const venues = [venue];

  for (const [position, listing] of examples.venues.entries()) {
    venues.push(
      await seedVenue(db, {
        organizerId: organizer.id,
        now: published,
        venueIndex: index,
        calendarOnly,
        listing,
        revised: position === 0 || (index > 0 && position === 1),
      }),
    );
  }

  await seedSampleShowcases(db, {
    organizerId: organizer.id,
    sampleIndex: selection.showcaseIndex,
    calendarOnly,
    adminId,
    publishedAt: published,
  });

  for (const [position, example] of examples.showcases.entries()) {
    await seedSampleShowcases(db, {
      organizerId: organizer.id,
      sampleIndex: selection.showcaseIndex,
      calendarOnly,
      adminId,
      example: { ...example, id: `collection-${position}` },
      publishedAt: new Date(published.getTime() + (position + 1) * 86400000),
    });
  }

  const packages = [];

  const packageCopies = [
    ...selection.packages.map((copy) => ({
      ...copy,
      eventType: selection.eventType,
    })),
    ...examples.packages,
  ];

  for (const [position, copy] of packageCopies.entries()) {
    const id = scenarioId(`rollout:package:${organizer.id}:${position}`);
    const version = position >= 2 && position < 8 ? 2 : 1;
    const inserted = await insertIfNew(db, "packages", {
      ...owner,
      id,
      slug: catalogSlug(copy.name),
      current_version_id: scenarioId(`catalog:v${version}:${id}`),
    });

    if (inserted) {
      const fitting = venues.filter((v) => v.max_guests >= copy.guests);

      const location =
        (position < 2 ? fitting[0] : fitting.find((v) => v.id !== venue.id)) ??
        fitting[0];

      const featured = index === 0 && position === 0;
      const compact =
        [6, 7, 9].includes(position) || (index === 0 && position === 10);
      const count = position < 2 ? (featured ? 2 : 1) : compact ? 2 : 3;

      for (let v = 1; v <= version; v++) {
        const versionId = scenarioId(`catalog:v${v}:${id}`);
        await db
          .insertInto("package_versions")
          .values({
            id: versionId,
            package_id: id,
            organizer_id: organizer.id,
            version_no: v,
            published_at: publishedAt(v + 1),
            created_at: publishedAt(v + 1),
            event_type: copy.eventType,
            name: copy.name,
            description: copy.description,
            price: copy.price - (version - v) * 2500,
            max_guests: copy.guests,
            duration_minutes: 360,
            venue_id: location?.id ?? null,
            venue_version_id: location?.version_id ?? null,
            venue_is_optional: Boolean(location),
            contents: sql<JsonValue>`${JSON.stringify(packageContentsSchema.parse(seedPackageContents()))}::jsonb`,
            addons: sql<JsonValue>`${JSON.stringify(packageAddonsInputSchema.parse(seedPackageAddons((part) => scenarioId(`rollout:addon:${id}:${part}`), position)))}::jsonb`,
          })
          .execute();

        if (location)
          await db
            .insertInto("package_version_venues")
            .values({
              organizer_id: organizer.id,
              package_version_id: versionId,
              venue_id: location.id,
              venue_version_id: location.version_id,
              sort_order: 0,
            })
            .execute();

        for (let offset = 0; offset < count; offset++) {
          const service = services[position + offset];
          const own = featured && offset === 0;
          await db
            .insertInto("package_version_services")
            .values({
              organizer_id: organizer.id,
              package_id: id,
              package_version_id: versionId,
              service_id: service.id,
              service_version_id: service.version_id,
              ...(own || service.pricing_mode === "rate"
                ? ownSeedTerms(service, own)
                : checkedSeedTerms),
              sort_order: offset,
            })
            .execute();
        }
      }

      await addPhotos(
        db,
        "package",
        id,
        organizer.id,
        adminId,
        copy,
        published,
        calendarOnly,
      );
    }

    packages.push(
      await db
        .selectFrom(currentCatalog("packages", "packages"))
        .selectAll()
        .where("id", "=", id)
        .where("organizer_id", "=", organizer.id)
        .where("package_type", "=", "catalog")
        .executeTakeFirstOrThrow(),
    );
  }

  const location = `${selection.city}, ${selection.province}`;
  const seededPackage = packages[0];

  const includedServiceIds = new Set(
    (
      await db
        .selectFrom("package_version_services")
        .select("service_id")
        .where("package_version_id", "=", seededPackage.version_id)
        .where("organizer_id", "=", organizer.id)
        .execute()
    ).map(({ service_id }) => service_id),
  );

  return {
    package: seededPackage,
    packages,
    venues,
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

const seedPackageContents = () => ({
  inclusions: [
    {
      type: "item",
      name: "Guest tables and chairs",
      quantity: 1,
      unit: "event",
    },
    { type: "item", name: "On-the-day coordinator", quantity: 1, unit: "team" },
    {
      type: "note",
      text: "Final layout and timing are confirmed with you before the event.",
    },
  ],
  exclusions: [
    "Transport and lodging outside the service area",
    "Permits and venue corkage fees",
  ],
});

const seedPackageAddons = (id: (part: string) => string, position: number) => [
  {
    id: id("guest"),
    label: "Additional guest",
    unit: "guest",
    priceMinor: 65_000,
  },
  ...(position === 0
    ? [
        {
          id: id("hour"),
          label: "Extra event hour",
          unit: "hour",
          priceMinor: 250_000,
        },
      ]
    : []),
];

async function addPhotos(
  db: SeedDb,
  kind: "package" | "service",
  id: string,
  organizerId: string,
  adminId: string,
  copy: CatalogCopy,
  createdAt: Date,
  calendarOnly: boolean,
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
          createdAt,
          calendarOnly,
        },
        { kind, id },
      ),
    );

  await db
    .updateTable(kind === "package" ? "packages" : "services")
    .set({
      thumbnail_media_id: mediaIds[0],
      gallery_media_ids: mediaIds.slice(0, 4),
    })
    .where("id", "=", id)
    .where("organizer_id", "=", organizerId)
    .execute();
}
