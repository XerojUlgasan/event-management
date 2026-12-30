import { strict as assert } from "node:assert";
import { test } from "node:test";
import { serviceInputSchema } from "../src/controllers/services/schemas.js";

const service = {
  name: "Catering",
  description: "Food service",
  pricingMode: "fixed" as const,
  basePriceMinor: 10000,
  contents: {
    inclusions: [{ type: "note" as const, text: "Setup" }],
    exclusions: ["Drinks"],
  },
  addons: [
    {
      id: "fountain",
      label: "Fountain",
      unit: "item" as const,
      priceMinor: 3000,
    },
  ],
};

test("service content accepts ordered contents and item add-ons", () => {
  assert.deepEqual(
    serviceInputSchema.parse(service).contents,
    service.contents,
  );
  assert.deepEqual(serviceInputSchema.parse(service).addons, service.addons);
});

test("service add-ons reject duplicate ids and rate units", () => {
  assert.equal(
    serviceInputSchema.safeParse({
      ...service,
      addons: [...service.addons, ...service.addons],
    }).success,
    false,
  );
  assert.equal(
    serviceInputSchema.safeParse({
      ...service,
      addons: [{ ...service.addons[0], unit: "guest" }],
    }).success,
    false,
  );
});
