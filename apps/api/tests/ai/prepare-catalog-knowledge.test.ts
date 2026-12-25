import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  CatalogSection,
  CatalogWidget,
} from "@event-management/contracts/catalog";
import type { PrepareCatalogKnowledgeInput } from "../../src/services/ai/workflows/prepare-catalog-knowledge.js";
import { prepareCatalogKnowledge } from "../../src/services/ai/workflows/prepare-catalog-knowledge.js";

const packageRecord = {
  id: "package-id",
  name: "Garden celebration",
  description: "A small outdoor celebration.",
  price: 12500,
  max_guests: 80,
  event_type: "Debut",
  duration_minutes: 360,
  default_down_payment_minor: "500000",
  venue_id: "venue-id",
  venue_is_optional: true,
  contents: {
    inclusions: [
      {
        type: "service",
        service_id: "11111111-1111-4111-8111-111111111111",
        pax: 50,
        minutes: 240,
      },
      { type: "item", name: "Chair covers", quantity: 80, unit: "item" },
      { type: "note", text: "Welcome drinks on arrival" },
    ],
    exclusions: ["Venue rental", "Audio equipment"],
  },
  package_type: "catalog",
  archived_at: null,
} satisfies Extract<
  PrepareCatalogKnowledgeInput,
  { kind: "package" }
>["record"];

const serviceRecord = {
  id: "service-id",
  name: "Live music",
  description: "A live music service.",
  category: "entertainment",
  provider_type: "in_house",
  available_quantity: 2,
  available_unit: "team",
  minimum_lead_days: 14,
  pricing_mode: "base_excess",
  base_price_minor: "90000",
  included_pax: 40,
  included_minutes: 180,
  extra_pax_rate_minor: "15000",
  extra_hour_rate_minor: "25000",
  maximum_pax: 120,
  maximum_minutes: 600,
  minimum_pax: null,
  rate_unit: null,
  archived_at: null,
} satisfies Extract<
  PrepareCatalogKnowledgeInput,
  { kind: "service" }
>["record"];

const fixedServiceRecord = {
  ...serviceRecord,
  pricing_mode: "fixed" as const,
  included_pax: null,
  included_minutes: null,
  extra_pax_rate_minor: null,
  extra_hour_rate_minor: null,
  maximum_pax: null,
  maximum_minutes: null,
};

function widget(
  type: CatalogWidget["type"],
  id: string,
  x: number,
  y: number,
  values: Partial<CatalogWidget> = {},
): CatalogWidget {
  return {
    id,
    type,
    x,
    y,
    w: 1,
    h: 1,
    markdown: "",
    media: null,
    alt: "",
    caption: "",
    autoplay: false,
    ...values,
  };
}

function section(
  title: string,
  widgets: CatalogWidget[],
  id = `section-${title}`,
): CatalogSection {
  return { id, title, widgets };
}

test("package overview uses peso units, capacity, and structured fields", () => {
  const [overview] = prepareCatalogKnowledge({
    kind: "package",
    record: packageRecord,
    sections: [],
    venueNames: new Map([["venue-id", "Garden Terrace"]]),
  });

  assert.equal(overview?.chunkKey, "text");
  const text = overview?.contentMarkdown ?? "";
  assert.match(text, /Price: PHP 12500 per package\./);
  assert.match(text, /Capacity: up to 80 guests\./);
  assert.match(text, /Event type: Debut/);
  assert.match(text, /Duration: 360 minutes\./);
  assert.match(text, /Default down payment: PHP 5000\./);
  assert.match(text, /Venue: Garden Terrace \(optional\)\./);
});

test("package contents serialize inclusions, items, notes, and exclusions", () => {
  const serviceNames = new Map([
    ["11111111-1111-4111-8111-111111111111", "Ceremony musicians"],
  ]);
  const text = prepareCatalogKnowledge({
    kind: "package",
    record: packageRecord,
    sections: [],
    serviceNames,
    venueNames: new Map(),
  })[0].contentMarkdown;

  assert.match(text, /Included service: Ceremony musicians — pax: 50 — minutes: 240/);
  assert.match(text, /Included item: Chair covers — 80 item/);
  assert.match(text, /Note: Welcome drinks on arrival/);
  assert.match(text, /- Venue rental/);
  assert.match(text, /- Audio equipment/);

  const unresolved = prepareCatalogKnowledge({
    kind: "package",
    record: packageRecord,
    sections: [],
  })[0].contentMarkdown;
  assert.match(
    unresolved,
    /Included service ID: 11111111-1111-4111-8111-111111111111/,
  );
});

test("structured field edits change the serialized text", () => {
  const input: PrepareCatalogKnowledgeInput = {
    kind: "package",
    record: packageRecord,
    sections: [],
    serviceNames: new Map([
      ["11111111-1111-4111-8111-111111111111", "Ceremony musicians"],
    ]),
  };
  const text = prepareCatalogKnowledge(input)[0].contentMarkdown;
  const changed = prepareCatalogKnowledge({
    ...input,
    record: {
      ...packageRecord,
      contents: {
        inclusions: [
          {
            type: "service",
            service_id: "11111111-1111-4111-8111-111111111111",
            pax: 60,
            minutes: 240,
          },
        ],
        exclusions: [],
      },
    },
  })[0].contentMarkdown;
  assert.notEqual(changed, text);
});

test("service overview describes base_excess dual limits and fixed pricing", () => {
  const excess = prepareCatalogKnowledge({
    kind: "service",
    record: serviceRecord,
    sections: [],
  })[0];
  const excessText = excess?.contentMarkdown ?? "";
  assert.match(excessText, /Pricing mode: base_excess/);
  assert.match(excessText, /Base price: PHP 900\./);
  assert.match(excessText, /Included pax: 40\./);
  assert.match(excessText, /Included minutes: 180\./);
  assert.match(excessText, /Extra pax rate: PHP 150 per pax\./);
  assert.match(excessText, /Extra hour rate: PHP 250 per hour\./);
  assert.match(excessText, /Maximum pax: 120\./);
  assert.match(excessText, /Maximum minutes: 600\./);
  assert.match(excessText, /Availability: 2 team/);
  assert.match(excessText, /Minimum lead days: 14\./);

  const fixed = prepareCatalogKnowledge({
    kind: "service",
    record: fixedServiceRecord,
    sections: [],
  })[0];
  const fixedText = fixed?.contentMarkdown ?? "";
  assert.match(fixedText, /Pricing mode: fixed/);
  assert.doesNotMatch(fixedText, /Included pax:/);
});

test("rate-mode service overviews state the rate unit and minimum pax", () => {
  const text = prepareCatalogKnowledge({
    kind: "service",
    record: {
      ...serviceRecord,
      pricing_mode: "rate",
      rate_unit: "pax",
      minimum_pax: 30,
    },
    sections: [],
  })[0]?.contentMarkdown;
  assert.match(text ?? "", /Rate: PHP 900 per pax\./);
  assert.match(text ?? "", /Minimum pax: 30\./);
  assert.doesNotMatch(text ?? "", /Included pax:|Base price:/);
});

test("each sample or uploaded photo keeps its context and media reference while videos are skipped", () => {
  const chunks = prepareCatalogKnowledge({
    kind: "service",
    record: serviceRecord,
    sections: [
      section("Gallery", [
        widget("photo", "uploaded-photo", 0, 0, {
          media: {
            id: "uploaded-media-id",
            kind: "image",
            source: "upload",
            url: "/v1/catalog-media/uploaded-media-id",
            mimeType: "image/jpeg",
          },
          alt: "Musician at the garden",
          caption: "Ceremony performance",
        }),
        widget("photo", "sample-photo", 0, 2, {
          media: {
            id: "sample-media-id",
            kind: "image",
            source: "sample",
            url: "/images/wedding.jpg",
          },
          alt: "Garden reception",
          caption: "",
        }),
        widget("video", "video-widget", 0, 1, {
          media: {
            id: "video-media-id",
            kind: "video",
            source: "upload",
            url: "/v1/catalog-media/video-media-id",
            mimeType: "video/mp4",
          },
          caption: "VIDEO CAPTION MUST NOT BE INCLUDED",
        }),
      ]),
    ],
  });

  const photos = chunks.filter((chunk) => chunk.chunkKey.startsWith("photo:"));

  assert.deepEqual(
    photos.map(({ chunkKey, mediaId }) => ({ chunkKey, mediaId })),
    [
      { chunkKey: "photo:uploaded-photo", mediaId: "uploaded-media-id" },
      { chunkKey: "photo:sample-photo", mediaId: "sample-media-id" },
    ],
  );
  assert.match(photos[0]?.contentMarkdown ?? "", /Catalog service: Live music/);
  assert.match(photos[0]?.contentMarkdown ?? "", /Section: Gallery/);
  assert.match(
    photos[0]?.contentMarkdown ?? "",
    /Alt text: Musician at the garden/,
  );
  assert.match(
    photos[0]?.contentMarkdown ?? "",
    /Caption: Ceremony performance/,
  );
  assert.match(photos[1]?.contentMarkdown ?? "", /Alt text: Garden reception/);
  assert.doesNotMatch(photos[1]?.contentMarkdown ?? "", /Caption:/);
  assert.ok(
    photos.every(
      (chunk) =>
        !chunk.contentMarkdown.includes("/images/wedding.jpg") &&
        !chunk.contentMarkdown.includes("/v1/catalog-media/") &&
        !chunk.contentMarkdown.includes("VIDEO CAPTION MUST NOT BE INCLUDED"),
    ),
  );
  assert.ok(chunks.every((chunk) => chunk.chunkKey !== "photo:video-widget"));
});

test("custom packages and archived catalog listings produce no chunks", () => {
  const packageInput = {
    kind: "package" as const,
    record: packageRecord,
    sections: [
      section("Details", [
        widget("markdown", "details", 0, 0, { markdown: "Text" }),
      ]),
    ],
  };
  assert.deepEqual(
    prepareCatalogKnowledge({
      ...packageInput,
      record: { ...packageRecord, package_type: "custom" },
    }),
    [],
  );
  assert.deepEqual(
    prepareCatalogKnowledge({
      ...packageInput,
      record: { ...packageRecord, archived_at: new Date() },
    }),
    [],
  );
  assert.deepEqual(
    prepareCatalogKnowledge({
      kind: "service",
      record: { ...serviceRecord, archived_at: new Date() },
      sections: packageInput.sections,
    }),
    [],
  );
});

test("preparation leaves the source input unchanged", () => {
  const input: PrepareCatalogKnowledgeInput = {
    kind: "package",
    record: packageRecord,
    sections: [
      section("Details", [
        widget("markdown", "later", 0, 2, { markdown: "Later." }),
        widget("markdown", "first", 0, 0, { markdown: "First." }),
      ]),
    ],
  };
  const before = structuredClone(input);

  prepareCatalogKnowledge(input);

  assert.deepEqual(input, before);
});
