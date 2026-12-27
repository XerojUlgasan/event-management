import assert from "node:assert/strict";
import { test } from "node:test";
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
  addons: [
    { id: "lights", label: "Fairy lights", unit: "item", priceMinor: 150000 },
  ],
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

test("package overview uses peso units, capacity, and structured fields", () => {
  const [overview] = prepareCatalogKnowledge({
    kind: "package",
    record: packageRecord,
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
    serviceNames,
    serviceBases: new Map([
      ["11111111-1111-4111-8111-111111111111", { pax: 40, minutes: 180 }],
    ]),
    venueNames: new Map(),
  })[0].contentMarkdown;

  assert.match(
    text,
    /Included service: Ceremony musicians — pax: 40 — minutes: 180/,
  );
  assert.match(text, /Included item: Chair covers — 80 item/);
  assert.match(text, /Note: Welcome drinks on arrival/);
  assert.match(text, /- Venue rental/);
  assert.match(text, /- Audio equipment/);
  assert.match(text, /- Fairy lights: PHP 1500 per item/);

  const unresolved = prepareCatalogKnowledge({
    kind: "package",
    record: packageRecord,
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
    serviceNames: new Map([
      ["11111111-1111-4111-8111-111111111111", "Ceremony musicians"],
    ]),
    serviceBases: new Map([
      ["11111111-1111-4111-8111-111111111111", { pax: 40, minutes: 180 }],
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
  const serviceChanged = prepareCatalogKnowledge({
    ...input,
    serviceBases: new Map([
      ["11111111-1111-4111-8111-111111111111", { pax: 60, minutes: 240 }],
    ]),
  })[0].contentMarkdown;
  assert.match(serviceChanged, /pax: 60 — minutes: 240/);
  assert.notEqual(serviceChanged, text);
});

test("service overview describes base_excess dual limits and fixed pricing", () => {
  const excess = prepareCatalogKnowledge({
    kind: "service",
    record: serviceRecord,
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
  })[0]?.contentMarkdown;
  assert.match(text ?? "", /Rate: PHP 900 per pax\./);
  assert.match(text ?? "", /Minimum pax: 30\./);
  assert.doesNotMatch(text ?? "", /Included pax:|Base price:/);
});

test("custom packages and archived catalog listings produce no chunks", () => {
  assert.deepEqual(
    prepareCatalogKnowledge({
      kind: "package",
      record: { ...packageRecord, package_type: "custom" },
    }),
    [],
  );
  assert.deepEqual(
    prepareCatalogKnowledge({
      kind: "package",
      record: { ...packageRecord, archived_at: new Date() },
    }),
    [],
  );
  assert.deepEqual(
    prepareCatalogKnowledge({
      kind: "service",
      record: { ...serviceRecord, archived_at: new Date() },
    }),
    [],
  );
});

test("preparation returns one text chunk and leaves the source unchanged", () => {
  const input: PrepareCatalogKnowledgeInput = {
    kind: "package",
    record: packageRecord,
  };
  const before = structuredClone(input);

  assert.deepEqual(
    prepareCatalogKnowledge(input).map(({ chunkKey, mediaId }) => [
      chunkKey,
      mediaId,
    ]),
    [["text", null]],
  );
  assert.deepEqual(input, before);
});
