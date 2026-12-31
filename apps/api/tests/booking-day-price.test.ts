import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizeCustomerDay,
  venueFits,
} from "@event-management/contracts/booking-day-choices";
import {
  priceBookingDay,
  type BookingDayPriceInput,
  type PricedService,
} from "@event-management/contracts/booking-day-price";
import { applyBookingDraftPatch } from "@event-management/contracts/booking-draft";
import {
  resolvePackageServiceTerms,
  validatePackageServiceTerms,
  packageServiceRequestProblems,
  packageContentsSchema,
  packageAddonsInputSchema,
  packageAddonsSchema,
  servicePricingTermsInputSchema,
  servicePricingTermsSchema,
} from "@event-management/contracts/catalog-service-terms";

const garden = {
  id: "garden",
  name: "Garden Wedding Package",
  priceMinor: 14_800_000,
  includedGuests: 50,
  durationMinutes: 300,
  addons: [
    { id: "guest", label: "Extra guest", unit: "guest", priceMinor: 65_000 },
    { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 300_000 },
    { id: "album", label: "Photo album", unit: "item", priceMinor: 200_000 },
  ],
  venueId: "hall",
  includedServiceIds: ["booth"],
} as const;

const booth: PricedService = {
  id: "booth",
  name: "Photo Booth",
  pricingMode: "base_excess",
  basePriceMinor: 1_500_000,
  includedPax: 50,
  includedMinutes: 180,
  extraPaxRateMinor: 10_000,
  extraHourRateMinor: 100_000,
};

const rooftop = {
  id: "roof",
  name: "Rooftop Deck",
  priceMinor: 4_000_000,
  overtimeRateMinor: 200_000,
  excessMinutes: 120,
};

const ana: BookingDayPriceInput = {
  guestCount: 65,
  package: garden,
  packageAddons: [{ addonId: "hour", quantity: 2 }],
  venue: null,
  services: [{ ...booth, requestedPax: 60 }],
};

const amounts = (input: BookingDayPriceInput) =>
  Object.fromEntries(
    priceBookingDay(input).lines.map(({ key, amountMinor }) => [
      key,
      amountMinor,
    ]),
  );

test("prices the package, its extras and an included service's extras", () => {
  const price = priceBookingDay(ana);

  assert.equal(price.totalMinor, 16_475_000);
  assert.equal(price.complete, true);
  assert.deepEqual(amounts(ana), {
    "package:garden:base": 14_800_000,
    "package:garden:guests": 975_000,
    "package:garden:addon:hour": 600_000,
    "service:booth:base": 0,
    "service:booth:guests": 100_000,
  });
});

test("charges a separate venue and its overtime beside package hours", () => {
  const input = { ...ana, venue: rooftop, services: [booth] };

  assert.equal(priceBookingDay(input).totalMinor, 20_775_000);
  assert.equal(amounts(input)["package:garden:addon:hour"], 600_000);
  assert.equal(amounts(input)["venue:roof:overtime"], 400_000);
  assert.equal(
    amounts({ ...input, venue: { ...rooftop, excessMinutes: 90 } })[
      "venue:roof:overtime"
    ],
    400_000,
  );
});

test("never charges the package's own venue or an included base", () => {
  const input = {
    ...ana,
    venue: { ...rooftop, id: "HALL" },
    services: [booth],
  };
  const { lines } = priceBookingDay(input);

  assert.ok(!lines.some(({ source }) => source === "venue"));
  assert.deepEqual(
    lines.filter(({ source }) => source === "service").map(({ key }) => key),
    ["service:booth:base"],
  );
});

test("leaves unpriced charges out of the total", () => {
  const price = priceBookingDay({
    ...ana,
    package: { ...garden, addons: garden.addons.slice(1) },
    venue: { ...rooftop, overtimeRateMinor: null },
    services: [],
  });

  assert.equal(price.complete, false);
  assert.equal(price.totalMinor, 14_800_000 + 600_000 + 4_000_000);
  assert.deepEqual(
    price.lines
      .filter(({ amountMinor }) => amountMinor === null)
      .map(({ part, quantity }) => [part, quantity]),
    [
      ["guests", 15],
      ["overtime", 2],
    ],
  );
});

test("prices separate services with both extras, fixed and rate modes", () => {
  const alone = { ...ana, package: null, packageAddons: [], guestCount: 60 };

  const total = (service: Partial<PricedService>, guestCount = 60) =>
    priceBookingDay({
      ...alone,
      guestCount,
      services: [{ ...booth, ...service }],
    }).totalMinor;

  assert.equal(total({ requestedPax: 60, requestedHours: 5 }), 1_800_000);
  assert.equal(total({ requestedPax: 50, requestedHours: 3.5 }), 1_600_000);
  assert.equal(total({ pricingMode: "fixed" }), 1_500_000);

  const rate = {
    pricingMode: "rate",
    basePriceMinor: 50_000,
    includedPax: null,
    includedMinutes: null,
    extraPaxRateMinor: null,
    extraHourRateMinor: null,
  } as const;

  // A per-guest rate has no minimum billing.
  assert.equal(total({ ...rate, rateUnit: "pax", requestedPax: 5 }), 250_000);
  assert.equal(
    total({ ...rate, rateUnit: "hour", requestedHours: 1.5 }),
    75_000,
  );

  const missing = priceBookingDay({
    ...alone,
    services: [{ ...booth, ...rate, rateUnit: "hour" }],
  });

  assert.equal(missing.complete, false);
  assert.equal(missing.totalMinor, 0);
});

test("accepts a separate service request beyond the package window", () => {
  const { problems } = priceBookingDay({
    ...ana,
    package: { ...garden, includedServiceIds: [] },
    services: [{ ...booth, requestedPax: 1000, requestedHours: 100 }],
  });

  assert.deepEqual(problems, []);
});

const dessert = {
  id: "dessert",
  pricingMode: "base_excess",
  includedPax: 30,
} as const;

const catalog = {
  package: garden,
  venue: { id: "roof", includedMinutes: 300 },
  services: [dessert, { ...dessert, id: "booth", includedPax: 50 }],
};

test("preserves attendance and included venue while deriving package time", () => {
  const day = normalizeCustomerDay(
    {
      startsAt: "2027-06-12T14:00:00+08:00",
      endsAt: "2027-06-12T15:00:00+08:00",
      guestCount: 150,
      packageAddons: [{ addonId: "hour", quantity: 2 }],
      venueId: "roof",
      services: [{ serviceId: "dessert" }, { serviceId: "booth" }],
    },
    catalog,
  );

  assert.equal(day.endsAt, "2027-06-12T13:00:00.000Z");
  assert.equal(day.venueMinutes, 420);
  assert.deepEqual(day.services, [
    { serviceId: "dessert", requestedPax: 150 },
    { serviceId: "booth" },
  ]);
  assert.equal(normalizeCustomerDay({}, catalog).guestCount, null);
  assert.equal(
    normalizeCustomerDay({ venueId: "hall", venueMinutes: 600 }, catalog)
      .venueId,
    "hall",
  );
});

test("uses venue hours without a package and no end without any hours", () => {
  const startsAt = "2027-06-12T22:00:00+08:00";
  const venueOnly = { ...catalog, package: null };

  assert.equal(
    normalizeCustomerDay(
      { startsAt, venueId: "roof", venueMinutes: 420 },
      venueOnly,
    ).endsAt,
    "2027-06-12T21:00:00.000Z",
  );
  assert.equal(
    normalizeCustomerDay({ startsAt, venueId: "roof" }, venueOnly).endsAt,
    "2027-06-12T19:00:00.000Z",
  );
  assert.equal(
    normalizeCustomerDay(
      { startsAt, endsAt: startsAt, services: [{ serviceId: "dessert" }] },
      { ...venueOnly, venue: null },
    ).endsAt,
    null,
  );
});

test("drops add-ons and venue time when a draft changes listing", () => {
  const [eventDayId, first, second] = [1, 2, 3].map(
    (n) => `00000000-0000-4000-8000-00000000000${n}`,
  ) as [string, string, string];

  const fields = {
    requestedDays: [
      {
        eventDayId,
        date: "2027-06-12",
        packageId: first,
        packageAddons: [{ addonId: "hour", quantity: 2 }],
        venueId: first,
        venueMinutes: 420,
      },
    ],
  };

  const patch = (change: object) =>
    applyBookingDraftPatch(fields, { upsertDays: [{ eventDayId, ...change }] })
      .requestedDays![0]!;

  assert.equal(patch({ packageId: second }).packageAddons, undefined);
  assert.equal(patch({ venueId: null }).venueMinutes, undefined);
  assert.equal(patch({ guestCount: 60 }).venueMinutes, 420);
});

test("a package saved with two per-guest add-ons stays readable but can't be saved again", () => {
  const addons = ["one", "two"].map((id) => ({
    id,
    label: id,
    unit: "guest",
    priceMinor: 100,
  }));

  assert.equal(packageAddonsSchema.parse(addons).length, 2);
  assert.equal(packageAddonsInputSchema.safeParse(addons).success, false);
});

test("an included amount requires its excess rate, and removed limits are rejected", () => {
  const terms = {
    pricingMode: "base_excess",
    basePriceMinor: 1_500_000,
    includedPax: 50,
    includedMinutes: 180,
    extraPaxRateMinor: 10_000,
    extraHourRateMinor: null,
  };

  assert.deepEqual(
    servicePricingTermsSchema
      .safeParse(terms)
      .error?.issues.map(({ path }) => path),
    [["extraHourRateMinor"]],
  );
  assert.equal(servicePricingTermsInputSchema.safeParse(terms).success, false);

  const complete = { ...terms, extraHourRateMinor: 10_000 };

  assert.equal(
    servicePricingTermsInputSchema.safeParse(complete).success,
    true,
  );

  for (const removed of ["minimumPax", "maximumPax", "maximumMinutes"])
    assert.equal(
      servicePricingTermsInputSchema.safeParse({ ...complete, [removed]: 200 })
        .success,
      false,
      removed,
    );
});

test("a quote can select individual lines even when the full estimate exceeds safe money", () => {
  const input = {
    ...ana,
    package: { ...garden, priceMinor: Number.MAX_SAFE_INTEGER },
  };
  assert.throws(() => priceBookingDay(input), /Booking day total is too large/);
  const quote = priceBookingDay(input, { linesOnly: true });
  assert.equal(quote.lines[0]?.amountMinor, Number.MAX_SAFE_INTEGER);
  assert.equal(quote.lines[1]?.amountMinor, 975_000);
});

test("a standalone service accepts any number of guests", () => {
  const service = { ...booth, pricingMode: "fixed" as const };
  const input = {
    ...ana,
    package: null,
    packageAddons: [],
    services: [service],
  };
  const estimate = priceBookingDay(input);

  assert.deepEqual(estimate.problems, []);
  assert.equal(estimate.totalMinor, 1_500_000);
  assert.equal(estimate.complete, true);
  const large = priceBookingDay({
    ...input,
    services: [{ ...service, requestedPax: 500, requestedHours: 100 }],
  });

  assert.deepEqual(large.problems, []);
  assert.equal(large.totalMinor, 1_500_000);
});

test("saving a service requires the included amount beside a configured extra rate", () => {
  const terms = {
    pricingMode: "base_excess",
    basePriceMinor: 10000,
    includedPax: null,
    includedMinutes: null,
    extraPaxRateMinor: 1000,
    extraHourRateMinor: 2000,
  };
  assert.ok(servicePricingTermsSchema.safeParse(terms).success);
  const saved = servicePricingTermsInputSchema.safeParse(terms);
  assert.deepEqual(
    saved.error?.issues.map(({ path }) => path),
    [["includedPax"], ["includedMinutes"]],
  );
});

test("package service terms price the issue 213 example and honor disabled extras", () => {
  const terms = {
    includedPax: 50,
    includedMinutes: 180,
    allowExtraGuests: true,
    allowExtraHours: true,
    extraPaxRateMinor: 5_000,
    extraHourRateMinor: 120_000,
  };
  const input = {
    ...ana,
    packageAddons: [],
    services: [
      { ...booth, requestedPax: 60, requestedHours: 4, packageTerms: terms },
    ],
  };
  assert.equal(priceBookingDay(input).totalMinor, 15_945_000);
  assert.equal(
    priceBookingDay({
      ...input,
      services: [
        {
          ...input.services[0],
          packageTerms: {
            ...terms,
            allowExtraGuests: false,
            allowExtraHours: false,
          },
        },
      ],
    }).totalMinor,
    15_775_000,
  );
  assert.equal(
    priceBookingDay({
      ...input,
      services: [{ ...input.services[0], requestedHours: 3.1 }],
    }).totalMinor,
    15_945_000,
  );
});

test("included rate services charge only for guests beyond the package allowance", () => {
  const price = priceBookingDay({
    ...ana,
    packageAddons: [],
    services: [
      {
        ...booth,
        pricingMode: "rate",
        rateUnit: "pax",
        basePriceMinor: 30_000,
        requestedPax: 60,
        packageTerms: {
          includedPax: 50,
          includedMinutes: null,
          allowExtraGuests: true,
          allowExtraHours: false,
          extraPaxRateMinor: 30_000,
          extraHourRateMinor: null,
        },
      },
    ],
  });
  assert.equal(price.totalMinor, 16_075_000);
});

test("package service terms come from the service or the package, never both", () => {
  const service = {
    pricingMode: "base_excess" as const,
    basePriceMinor: 400_000,
    includedPax: 30,
    includedMinutes: 120,
    extraPaxRateMinor: 5_000,
    extraHourRateMinor: 150_000,
  };
  const checked = {
    serviceId: "00000000-0000-4000-8000-000000000001",
    useStandaloneConfig: true,
    pricingMode: null,
    rateUnit: null,
    basePriceMinor: null,
    includedPax: null,
    includedMinutes: null,
    allowExtraGuests: false,
    allowExtraHours: false,
    extraPaxRateMinor: null,
    extraHourRateMinor: null,
    sortOrder: 0,
  };
  assert.deepEqual(validatePackageServiceTerms(service, checked), []);
  assert.deepEqual(resolvePackageServiceTerms(service, checked), {
    ...service,
    addPriceMinor: 0,
    rateUnit: null,
    allowExtraGuests: true,
    allowExtraHours: true,
  });
  // An included amount without a rate allows no extra.
  const noRate = resolvePackageServiceTerms(
    { ...service, extraPaxRateMinor: null },
    checked,
  );
  assert.equal(noRate.allowExtraGuests, false);
  assert.equal(
    packageServiceRequestProblems(noRate, { requestedPax: 60 }).length,
    1,
  );

  const own = {
    ...checked,
    useStandaloneConfig: false,
    pricingMode: "base_excess" as const,
    basePriceMinor: 0,
    addPriceMinor: 300_000,
    includedPax: 50,
    includedMinutes: 300,
    allowExtraGuests: true,
    allowExtraHours: true,
    extraPaxRateMinor: 8_000,
    extraHourRateMinor: 120_000,
  };
  assert.deepEqual(validatePackageServiceTerms(service, own), []);
  const terms = resolvePackageServiceTerms(service, own);
  assert.equal(terms.basePriceMinor, 0);
  assert.equal(terms.addPriceMinor, 300_000);
  assert.equal(terms.extraPaxRateMinor, 8_000);
  // A blank rate never falls back to the service.
  assert.deepEqual(
    validatePackageServiceTerms(service, {
      ...own,
      extraPaxRateMinor: null,
    }).map(({ field }) => field),
    ["extraPaxRateMinor"],
  );
  const disabled = resolvePackageServiceTerms(service, {
    ...own,
    allowExtraGuests: false,
    allowExtraHours: false,
    extraPaxRateMinor: null,
    extraHourRateMinor: null,
  });
  assert.equal(disabled.extraPaxRateMinor, null);
  assert.equal(
    packageServiceRequestProblems(disabled, {
      requestedPax: 60,
      requestedHours: 6,
    }).length,
    2,
  );

  const rate = {
    ...own,
    pricingMode: "rate" as const,
    rateUnit: "pax" as const,
    basePriceMinor: 30_000,
    includedMinutes: null,
    allowExtraHours: false,
    extraPaxRateMinor: null,
    extraHourRateMinor: null,
  };
  assert.deepEqual(
    validatePackageServiceTerms(service, rate).map((problem) => problem.field),
    ["pricingMode", "basePriceMinor"],
  );
  // Legacy immutable versions still resolve the excess rate.
  assert.equal(
    resolvePackageServiceTerms(service, rate).extraPaxRateMinor,
    30_000,
  );
  assert.deepEqual(
    validatePackageServiceTerms(service, { ...own, includedPax: null }).map(
      ({ field }) => field,
    ),
    ["includedPax"],
  );
  assert.deepEqual(
    validatePackageServiceTerms({ pricingMode: "rate" }, checked).map(
      ({ field }) => field,
    ),
    ["useStandaloneConfig"],
  );
});

test("extra catering guests add to the package and photo booth charges", () => {
  const input = {
    ...ana,
    packageAddons: [],
    package: { ...garden, includedServiceIds: ["booth", "catering"] },
    services: [
      {
        ...booth,
        requestedPax: 60,
        requestedHours: 4,
        packageTerms: {
          includedPax: 50,
          includedMinutes: 180,
          allowExtraGuests: true,
          allowExtraHours: true,
          extraPaxRateMinor: 5_000,
          extraHourRateMinor: 120_000,
        },
      },
      {
        ...booth,
        id: "catering",
        name: "Catering",
        requestedPax: 65,
        packageTerms: {
          includedPax: 50,
          includedMinutes: null,
          allowExtraGuests: true,
          allowExtraHours: false,
          extraPaxRateMinor: 50_000,
          extraHourRateMinor: null,
        },
      },
    ],
  };
  assert.equal(priceBookingDay(input).totalMinor, 16_695_000);
});

test("unpriced enabled extras are marked price on request", () => {
  const result = priceBookingDay({
    ...ana,
    packageAddons: [],
    services: [
      {
        ...booth,
        requestedPax: 60,
        packageTerms: {
          includedPax: 50,
          includedMinutes: null,
          allowExtraGuests: true,
          allowExtraHours: false,
          extraPaxRateMinor: null,
          extraHourRateMinor: null,
        },
      },
    ],
  });
  assert.equal(result.complete, false);
  assert.equal(
    result.lines.find(
      (line) => line.part === "guests" && line.source === "service",
    )?.amountMinor,
    null,
  );
});

test("package contents reject service entries but retain items, notes and exclusions", () => {
  assert.equal(
    packageContentsSchema.safeParse({
      inclusions: [
        { type: "service", service_id: "00000000-0000-4000-8000-000000000001" },
      ],
      exclusions: [],
    }).success,
    false,
  );
  assert.equal(
    packageContentsSchema.safeParse({
      inclusions: [
        { type: "item", name: "Chairs", quantity: 1, unit: "event" },
        { type: "note", text: "Setup included" },
      ],
      exclusions: ["Transport"],
    }).success,
    true,
  );
});

test("attendance gates venue options but never caps catering orders", () => {
  assert.equal(venueFits(50, 60, 50), false);
  assert.equal(venueFits(80, 60, 50), true);
  assert.equal(venueFits(80, 81, 50), false);
  assert.equal(venueFits(90, 60, 100), false);
  assert.equal(venueFits(50, 50, 50), true);
  const input = {
    ...ana,
    packageAddons: [],
    guestCount: 50,
    services: [{ ...booth, requestedPax: 80 }],
  };
  assert.equal(amounts(input)["service:booth:guests"], 300000);
  assert.equal(amounts(input)["package:garden:guests"], undefined);
});
test("a second included venue and No venue keep the full ₱177,000 estimate", () => {
  const catering = {
    ...booth,
    id: "catering",
    name: "Catering",
    includedPax: 100,
    requestedPax: 120,
    extraPaxRateMinor: 50000,
    addons: [
      {
        id: "fountain",
        unit: "item" as const,
        label: "Chocolate fountain",
        priceMinor: 300000,
      },
    ],
    addonQuantities: [{ addonId: "fountain", quantity: 1 }],
  };
  const input = {
    guestCount: 120,
    package: {
      ...garden,
      includedGuests: 100,
      priceMinor: 15000000,
      venueIds: ["hall", "roof"],
      includedServiceIds: ["booth", "catering"],
    },
    packageAddons: [],
    venue: rooftop,
    services: [catering, { ...booth, requestedHours: 4 }],
  };

  for (const venue of [rooftop, null]) {
    const price = priceBookingDay({ ...input, venue });
    assert.equal(price.complete, true);
    assert.equal(price.totalMinor, 17700000);
    assert.equal(
      price.lines.some((line) => line.source === "venue"),
      false,
    );
  }

  catering.addonQuantities = [];
  assert.equal(priceBookingDay(input).totalMinor, 17400000);
});

test("a package with no add-ons keeps same-named service items separate on each day", () => {
  const withPrints = (id: string, priceMinor: number, quantity: number) => ({
    ...booth,
    id,
    addons: [
      { id: "print", label: "Print", unit: "item" as const, priceMinor },
    ],
    addonQuantities: [{ addonId: "print", quantity }],
  });

  for (const [photos, menus] of [
    [3, 1],
    [1, 2],
  ]) {
    const price = priceBookingDay({
      guestCount: 50,
      package: {
        ...garden,
        addons: [],
        includedServiceIds: ["booth", "stationery"],
      },
      packageAddons: [],
      venue: null,
      services: [
        withPrints("booth", 10000, photos),
        withPrints("stationery", 5000, menus),
      ],
    });
    assert.deepEqual(
      price.lines
        .filter((line) => line.part === "item")
        .map(({ sourceId, quantity, amountMinor }) => [
          sourceId,
          quantity,
          amountMinor,
        ]),
      [
        ["booth", photos, photos * 10000],
        ["stationery", menus, menus * 5000],
      ],
    );
    assert.equal(
      price.totalMinor,
      garden.priceMinor + photos * 10000 + menus * 5000,
    );
  }
});

test("a paid package option replaces the standalone fee and bills only chosen extras", () => {
  const input = { ...ana, guestCount: 50, packageAddons: [], services: [] };
  const option = {
    ...booth,
    id: "optional",
    requestedHours: 4,
    packageTerms: {
      ...booth,
      addPriceMinor: 300_000,
      allowExtraGuests: true,
      allowExtraHours: true,
    },
    addons: [
      { id: "print", label: "Print", unit: "item" as const, priceMinor: 5000 },
    ],
    addonQuantities: [{ addonId: "print", quantity: 2 }],
  };
  const price = priceBookingDay({ ...input, services: [option] });
  assert.equal(
    price.totalMinor,
    garden.priceMinor + 300_000 + 100_000 + 10_000,
  );
  assert.deepEqual(
    price.lines
      .filter((line) => line.source === "service")
      .map((line) => [line.part, line.amountMinor, line.included]),
    [
      ["base", 300_000, false],
      ["hours", 100_000, false],
      ["item", 10_000, false],
    ],
  );
  assert.equal(priceBookingDay(input).totalMinor, garden.priceMinor);
});

test("package hours cap included and optional service selections", () => {
  const pkg = { ...garden, durationMinutes: 360 };
  const terms = {
    ...booth,
    includedMinutes: 240,
    allowExtraGuests: true,
    allowExtraHours: true,
  };

  const services = (hours: number | null) => [
    { ...booth, packageTerms: terms, requestedHours: hours },
    {
      ...booth,
      id: "duo",
      name: "Duo",
      packageTerms: { ...terms, addPriceMinor: 300000 },
      requestedHours: hours,
    },
    { ...booth, id: "separate", requestedHours: 8 },
  ];

  const input = { ...ana, package: pkg, packageAddons: [], guestCount: 50 };

  assert.deepEqual(
    priceBookingDay({ ...input, services: services(6) }).problems,
    [],
  );
  assert.deepEqual(
    priceBookingDay({ ...input, services: services(6.01) }).problems.map(
      ({ sourceId, code }) => [sourceId, code],
    ),
    [
      ["booth", "package_service_time"],
      ["duo", "package_service_time"],
    ],
  );

  const extended = {
    ...input,
    packageAddons: [{ addonId: "hour", quantity: 1 }],
  };
  const price = priceBookingDay({ ...extended, services: services(7) });
  assert.deepEqual(price.problems, []);
  assert.equal(
    amounts({ ...extended, services: services(7) })["service:duo:hours"],
    300000,
  );
  assert.equal(
    amounts({ ...extended, services: services(null) })["service:duo:hours"],
    undefined,
  );
  assert.equal(
    amounts({ ...extended, services: services(null) })[
      "package:garden:addon:hour"
    ],
    300000,
  );
  assert.deepEqual(
    priceBookingDay({
      ...input,
      package: { ...pkg, durationMinutes: null },
      services: services(8),
    }).problems,
    [],
  );

  const fractional = { ...input, package: { ...pkg, durationMinutes: 380 } };
  assert.deepEqual(
    priceBookingDay({ ...fractional, services: services(380 / 60) }).problems,
    [],
  );
  assert.equal(
    priceBookingDay({ ...fractional, services: services(6.34) }).problems
      .length,
    2,
  );
});
