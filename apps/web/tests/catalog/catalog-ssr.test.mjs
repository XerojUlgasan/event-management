import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { Window } from "happy-dom";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Vite processes the real TSX and its CSS imports, as the Astro SSR build does.
const root = fileURLToPath(new URL("../../", import.meta.url));

let server,
  cacheDir,
  content,
  publicDetails,
  publicPackage,
  publicCards,
  markdownUi,
  scrollLock;

let CatalogFiltersForm,
  readCatalogFilters,
  catalogPageLinks,
  loadPackage,
  loadService;

before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "clemora-catalog-ssr-"));
  server = await createServer({
    root,
    cacheDir,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    esbuild: { jsx: "automatic" },
    resolve: {
      noExternal: ["@uiw/react-markdown-preview"],
      external: ["@babel/runtime"],
    },
    logLevel: "silent",
  });
  scrollLock = await server.ssrLoadModule(
    "/src/components/catalog/catalog-scroll-lock.ts",
  );
  content = await server.ssrLoadModule(
    "/src/components/catalog/CatalogContent.tsx",
  );
  publicDetails = await server.ssrLoadModule(
    "/src/components/public/catalog/PublicCatalogDetail.tsx",
  );
  publicPackage = await server.ssrLoadModule(
    "/src/components/public/catalog/PublicPackageDetail.tsx",
  );
  ({ CatalogFiltersForm } = await server.ssrLoadModule(
    "/src/components/catalog/CatalogFiltersForm.tsx",
  ));
  ({ readCatalogFilters, catalogPageLinks, loadPackage, loadService } =
    await server.ssrLoadModule("/src/lib/server/catalog/load-catalog.ts"));
  publicCards = await server.ssrLoadModule(
    "/src/components/public/catalog/CatalogCards.tsx",
  );
  markdownUi = await server.ssrLoadModule(
    "/@fs" +
      fileURLToPath(
        new URL(
          "../../../../packages/ui/src/molecules/Markdown.tsx",
          import.meta.url,
        ),
      ),
  );
});
after(async () => {
  try {
    await server?.close();
  } finally {
    if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
  }
});

const render = (component, props) =>
  renderToStaticMarkup(createElement(component, props));

test("the shared filter form renders native GET controls and keeps workspace submission", () => {
  const packages = render(CatalogFiltersForm, {
    kind: "packages",
    action: "/packages",
    filters: { eventType: "Wedding", minPricePesos: 0, guests: 150 },
  });
  assert.match(packages, /<form[^>]*action="\/packages"[^>]*method="get"/);
  assert.match(packages, /name="eventType"/);
  assert.match(packages, /<option value="Wedding" selected="">/);
  assert.match(packages, /name="minPricePesos" value="0"/);
  assert.match(packages, /name="guests" value="150"/);
  assert.match(packages, /<a[^>]*href="\/packages">Clear<\/a>/);
  assert.doesNotMatch(
    packages,
    /name="cursor"|name="previous"|name="pricingType"/,
  );

  const services = render(CatalogFiltersForm, {
    kind: "services",
    action: "/services",
    filters: { pricingType: "fixed" },
  });
  assert.match(services, /name="priceRangeType" value="fixed"/);
  assert.match(services, /Min fixed price/);
  assert.doesNotMatch(services, /name="guests"/);

  const workspace = render(CatalogFiltersForm, {
    kind: "services",
    filters: {},
    onApply: () => {},
  });

  assert.doesNotMatch(workspace, /action=|method=|name="minPricePesos"/);
  assert.match(
    workspace,
    /<button[^>]*type="reset"[^>]*disabled="">Clear<\/button>/,
  );
});

test("native service GET drops stale bounds and cursor links retain only applied filters", () => {
  const url = new URL("https://example.test/services");

  const nativeFilters = (query) =>
    readCatalogFilters("services", new URLSearchParams(query));

  for (const type of ["", "base_excess"]) {
    const filters = nativeFilters(
      `pricingType=${type}&priceRangeType=fixed&minPricePesos=0&maxPricePesos=5000`,
    );
    assert.equal(filters.minPricePesos, undefined);
    assert.equal(filters.maxPricePesos, undefined);
    assert.equal(filters.pricingType, type || undefined);
  }

  for (const marker of ["", "&priceRangeType=fixed"]) {
    const filters = nativeFilters(
      `pricingType=fixed&minPricePesos=0&maxPricePesos=5000${marker}`,
    );
    assert.equal(filters.minPricePesos, 0);
    assert.equal(filters.maxPricePesos, 5000);
    const { next } = catalogPageLinks(url, "opaque+/=", filters);
    const params = new URL(next, url).searchParams;
    assert.equal(params.get("pricingType"), "fixed");
    assert.equal(params.get("minPricePesos"), "0");
    assert.equal(params.get("maxPricePesos"), "5000");
    assert.equal(params.get("cursor"), "opaque+/=");
    assert.equal(params.get("previous"), "");
    assert.equal(params.get("priceRangeType"), null);
  }
});

const markdown = {
  source:
    "# Heading\n\n*italic* and **bold**\n\n- First item\n- Second item\n\n[Safe link](https://example.com)\n\n| Name | Value |\n| --- | --- |\n| One | Two |\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1))",
};

const packageItem = {
  name: "Celebration",
  description: "Package summary",
  maxGuests: 120,
  price: { kind: "fixed", currency: "PHP", amountMinor: 125000 },
  slug: "celebration",
};

const service = {
  name: "Catering",
  description: "Service **summary**",
  pricingMode: "rate",
  rateUnit: "hour",
  basePriceMinor: 32100,
};

test("public package renders the structured detail with the booking action", () => {
  const action = createElement(
    "a",
    { className: "button button-primary", href: "/login" },
    "Book now",
  );
  const actual = render(publicPackage.PublicPackageDetail, {
    item: packageItem,
    children: action,
  });
  assert.equal(
    actual,
    render(content.PackageDetail, { item: packageItem, bookingAction: action }),
  );

  for (const value of [
    "Celebration",
    "Package summary",
    "120 guests included",
    "Book now",
  ])
    assert.ok(actual.includes(value), value);

  assert.match(actual, /1,250/);
  assert.doesNotMatch(actual, /Package services/);
  assert.match(actual, /Expected guests/);
});
test("public service renders its structured detail and metadata", () => {
  const serviceHtml = render(publicDetails.PublicServiceDetail, {
    item: service,
  });
  assert.equal(serviceHtml, render(content.ServiceDetail, { item: service }));
  assert.match(serviceHtml, /321/);
  assert.match(serviceHtml, /<strong>summary<\/strong>/);
});
test("fixed service shows ordered contents and item controls", () => {
  const html = render(content.ServiceDetail, {
    item: {
      ...service,
      pricingMode: "fixed",
      basePriceMinor: 10000,
      addons: [
        { id: "fountain", label: "Fountain", unit: "item", priceMinor: 300000 },
      ],
      contents: {
        inclusions: [
          { type: "note", text: "First note" },
          { type: "item", name: "Chairs", quantity: 2, unit: "item" },
        ],
        exclusions: ["Fireworks"],
      },
    },
  });
  assert.ok(html.indexOf("First note") < html.indexOf("Chairs"));
  assert.match(html, /Fireworks/);
  assert.match(html, /Fountain/);
  assert.match(html, /Expected guests/);
});
test("package estimate displays venue capacity and expected guests", () => {
  const venue = {
    id: "small",
    name: "Small hall",
    slug: "small",
    location: null,
    imageUrl: null,
    fixedPricePesos: null,
    maxGuests: 50,
  };
  const item = {
    ...packageItem,
    maxGuests: 50,
    details: {
      inclusions: [],
      venue,
      venues: [
        venue,
        { ...venue, id: "large", name: "Large hall", maxGuests: 80 },
      ],
    },
  };
  const html = render(content.PackageDetail, { item, initialGuests: 60 });
  assert.match(html, /Expected guests/);
  assert.match(html, /Capacity 50; needs 60 guests/);
  assert.match(html, /Large hall/);
  assert.match(html, /No venue/);
});
test("package venue capacity has no dangling separator", () => {
  const base = {
    id: "v",
    name: "Hall",
    slug: "hall",
    imageUrl: null,
    fixedPricePesos: null,
    maxGuests: 50,
  };
  const display = (location, locationPin) =>
    render(content.PackageDetail, {
      item: {
        ...packageItem,
        details: { inclusions: [], venue: { ...base, location, locationPin } },
      },
    });
  assert.doesNotMatch(display(null, null), /· Up to 50 guests/);
  assert.match(display("Old street", null), /Old street · Up to 50 guests/);
  const mapped = display("New street", { latitude: 14, longitude: 121 });
  assert.match(mapped, /New street/);
  assert.match(mapped, /Up to 50 guests/);
  assert.doesNotMatch(mapped, /· Up to 50 guests/);
});
test("SSR renders complete sanitized Markdown in the service description", () => {
  const html = render(publicDetails.PublicServiceDetail, {
    item: { ...service, description: markdown.source },
  });

  for (const pattern of [
    /<h1[^>]*>.*?Heading<\/h1>/,
    /<em>italic<\/em>/,
    /<strong>bold<\/strong>/,
    /<ul>/,
    /<li>First item<\/li>/,
    /href="https:\/\/example.com"/,
    /<table>/,
    /<td>Two<\/td>/,
  ])
    assert.match(html, pattern);

  assert.doesNotMatch(html, /<script|javascript:|onerror=/i);
});

test("private package detail retains description without a booking action", () => {
  const html = render(content.PackageDetail, {
    item: packageItem,
  });
  assert.match(html, /Package summary/);
  assert.doesNotMatch(
    html,
    /Package services|Catering · Included|Music · Optional|Book now/,
  );
  assert.match(html, /120 guests included/);
});

test("fixed service renders its price, included hours and excess billing terms", () => {
  const item = {
    ...service,
    pricingMode: "base_excess",
    rateUnit: null,
    basePriceMinor: 600000,
    includedMinutes: 360,
    extraHourRateMinor: 80000,
  };
  const html = render(publicDetails.PublicServiceDetail, { item });
  assert.equal(html, render(content.ServiceDetail, { item }));
  assert.match(html, /<strong>₱6,000<\/strong><span>for 6 hours<\/span>/);
  assert.match(html, /Extra hour<\/dt><dd>₱800 per hour/);
  assert.match(html, /Estimate your total/);
  assert.doesNotMatch(html, /round up/);
  const single = render(content.ServiceDetail, {
    item: { ...item, includedMinutes: 60 },
  });
  assert.match(single, /for 1 hour</);
});

test("unpriced service renders safely", () => {
  const serviceHtml = render(publicDetails.PublicServiceDetail, {
    item: { ...service, basePriceMinor: null },
  });
  assert.match(serviceHtml, /Price on request/);
});

test("Markdown requests light mode", () => {
  const html = render(markdownUi.Markdown, { source: "**Light content**" });
  assert.match(html, /data-color-mode="light"/);
  assert.match(html, /<strong>Light content<\/strong>/);
});

test("stacked catalog scroll locks restore the original overflow in either close order", () => {
  const originalDocument = globalThis.document;
  globalThis.document = { body: { style: { overflow: "auto" } } };

  try {
    const releaseParent = scrollLock.lockCatalogScroll();
    const releaseChild = scrollLock.lockCatalogScroll();
    releaseParent();
    assert.equal(document.body.style.overflow, "hidden");
    releaseChild();
    assert.equal(document.body.style.overflow, "auto");
    releaseChild();
    const releaseFirst = scrollLock.lockCatalogScroll();
    const releaseSecond = scrollLock.lockCatalogScroll();
    releaseSecond();
    assert.equal(document.body.style.overflow, "hidden");
    releaseFirst();
    assert.equal(document.body.style.overflow, "auto");
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});

test("published storefront cards open their listing under the selected organizer", async () => {
  const { OrganizerCatalogCards } = await server.ssrLoadModule(
    "/src/components/catalog/OrganizerCatalogCards.tsx",
  );

  for (const collection of ["packages", "services", "venues", "showcases"]) {
    for (const organizerSlug of ["styled-by-amac", "luna-events"]) {
      const html = renderToStaticMarkup(
        createElement(OrganizerCatalogCards, {
          entries: [
            {
              organizer: {
                id: organizerSlug,
                slug: organizerSlug,
                name: organizerSlug,
              },
              listing: {
                id: "listing-id",
                slug: "celebration",
                collection,
                name: "Celebration",
                description: "An outdoor celebration.",
                imageUrl: "/images/hero.jpg",
                ...(collection === "services"
                  ? {
                      pricePesos: null,
                      pricing: {
                        pricingMode: "fixed",
                        basePriceMinor: 150000,
                        includedPax: null,
                        includedMinutes: null,
                        extraHourRateMinor: null,
                      },
                    }
                  : { pricePesos: 1500 }),
                maxGuests: 45,
                location: "Davao City",
              },
            },
          ],
        }),
      );
      assert.ok(
        html.includes(`href="/o/${organizerSlug}/${collection}/celebration"`),
      );
      assert.match(html, />Celebration</);
      assert.doesNotMatch(
        html,
        /ui-listing-card-description|An outdoor celebration\./,
      );

      if (collection === "packages" || collection === "services")
        assert.match(html, /₱1,500/);

      if (collection === "packages") assert.match(html, /45 guests included/);

      if (collection === "venues" || collection === "services")
        assert.match(html, /Up to 45 guests/);

      if (collection === "venues") assert.match(html, /Davao City/);
    }
  }
});

test("organizer previews retain storefront links and locations without descriptions", async () => {
  const { OrganizerDirectory } = await server.ssrLoadModule(
    "/src/components/catalog/OrganizerDirectory.tsx",
  );
  const organizers = [
    {
      id: "davao-events",
      slug: "davao-events",
      name: "Davao Events",
      location: "Davao City",
      description: "An outdoor celebration.",
      imageUrl: "/images/hero.jpg",
    },
  ];

  for (const searchable of [false, true]) {
    const html = render(OrganizerDirectory, { organizers, searchable });
    assert.match(html, /href="\/o\/davao-events"/);
    assert.match(html, />Davao Events</);
    assert.match(html, />Davao City</);
    assert.doesNotMatch(
      html,
      /ui-listing-card-description|An outdoor celebration\./,
    );
  }
});

test("discovery interleaves organizers, keeps successful catalogs, and skips removed storefronts", async (t) => {
  const { loadPublicDiscovery } = await server.ssrLoadModule(
    "/src/lib/server/catalog/load-public-discovery.ts",
  );
  const { discoveryListings } = await server.ssrLoadModule(
    "/src/lib/utils/catalog/organizer-catalog.ts",
  );

  const organizers = ["first", "failed", "second", "removed"].map((slug) => ({
    id: slug,
    name: slug,
    slug,
  }));

  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith("/organizer-directory"))
      return Response.json({ organizers });

    if (url.endsWith("/failed/catalog"))
      return new Response(null, { status: 503 });

    if (url.endsWith("/removed/catalog"))
      return new Response(null, { status: 404 });

    const organizer = organizers.find(({ slug }) =>
      url.endsWith(`/${slug}/catalog`),
    );

    assert.ok(organizer, url);

    return Response.json({
      organizer,
      items: [
        { slug: "package-one", collection: "packages" },
        { slug: "venue-one", collection: "venues" },
        { slug: "package-two", collection: "packages" },
      ],
    });
  });

  const discovery = await loadPublicDiscovery();
  assert.deepEqual(discovery.organizers, organizers);
  assert.equal(discovery.catalogFailed, true);
  assert.deepEqual(
    discoveryListings(discovery.catalogs, "packages").map(
      ({ organizer, listing }) => `${organizer.slug}/${listing.slug}`,
    ),
    [
      "first/package-one",
      "second/package-one",
      "first/package-two",
      "second/package-two",
    ],
  );
});

test("service listing prices read structured terms", async () => {
  const { organizerListingPrice } = await server.ssrLoadModule(
    "/src/lib/utils/catalog/organizer-catalog.ts",
  );

  const price = (pricing) =>
    organizerListingPrice({
      collection: "services",
      pricePesos: null,
      pricing: pricing && {
        includedPax: null,
        includedMinutes: null,
        extraHourRateMinor: null,
        ...pricing,
      },
    });

  const base = { pricingMode: "base_excess", basePriceMinor: 600000 };

  assert.equal(
    price({ pricingMode: "fixed", basePriceMinor: 600000 }),
    "₱6,000 per booking",
  );
  assert.equal(
    price({ pricingMode: "rate", rateUnit: "pax", basePriceMinor: 25050 }),
    "₱250.50 / pax",
  );
  assert.equal(
    price({ ...base, includedPax: 50, includedMinutes: 240 }),
    "₱6,000 for 50 guests and 4 hours",
  );
  assert.equal(
    price({ pricingMode: "rate", rateUnit: "hour", basePriceMinor: 600000 }),
    "₱6,000 / hour",
  );
  // The quote charges this flat, so the listing must not show it as hourly.
  assert.equal(price({ ...base, extraHourRateMinor: 600000 }), "₱6,000");
  assert.equal(price(undefined), "Price on request");
});

test("catalog links, preview buttons, and management actions share the listing card", async () => {
  const { CatalogListingCard } = await server.ssrLoadModule(
    "/src/components/catalog/CatalogListingCards.tsx",
  );
  const { CatalogCard, CatalogCardActions } = await server.ssrLoadModule(
    "/src/components/catalog/CatalogCard.tsx",
  );
  const browser = new Window();

  try {
    const { document } = browser;
    document.body.innerHTML = [
      render(CatalogListingCard, {
        kind: "service",
        item: service,
        action: { href: "/services/photo-booth" },
      }),
      render(CatalogListingCard, {
        kind: "service",
        item: service,
        action: { onPreview: () => {} },
      }),
      render(CatalogCard, {
        title: service.name,
        metadata: [{ label: "Price", value: "₱1,500" }],
        action: createElement(CatalogCardActions, {
          name: service.name,
          status: { label: "Published", tone: "success" },
          actions: [{ label: "Archive", onSelect: () => {} }],
          onEdit: () => {},
        }),
      }),
    ].join("");

    const cards = document.querySelectorAll("article.ui-listing-card");
    assert.equal(cards.length, 3);

    for (const card of cards) {
      assert.ok(card.querySelector(".ui-listing-card-media"));
      assert.equal(
        card.querySelector(".ui-listing-card-title").textContent,
        service.name,
      );
    }

    assert.equal(
      cards[0].querySelector("a").getAttribute("href"),
      "/services/photo-booth",
    );
    assert.equal(cards[0].querySelectorAll("a, button, summary").length, 1);
    assert.ok(!cards[0].querySelector(".ui-listing-card-description"));
    assert.match(
      cards[0].querySelector(".ui-listing-card-link-cue").textContent,
      /View service/,
    );
    assert.match(cards[1].querySelector("button").textContent, /View service/);
    assert.ok(!cards[1].querySelector("a"));
    assert.equal(
      cards[1].querySelector(".ui-listing-card-description").textContent,
      service.description,
    );
    assert.match(
      cards[2].querySelector("summary").getAttribute("aria-label"),
      /More actions/,
    );
    assert.match(
      cards[2].querySelector(".ui-listing-card-actions").textContent,
      /Published.*Archive.*Edit/,
    );
    assert.ok(!cards[2].querySelector("a button"));
  } finally {
    await browser.happyDOM.close();
  }
});

test("public catalog thumbnails use the brand for absent images and retain dedicated images", () => {
  for (const [component, item] of [
    [publicCards.PackageCards, packageItem],
    [publicCards.ServiceCards, service],
  ]) {
    const empty = render(component, {
      items: [{ ...item, id: "one", imageUrl: null }],
    });
    assert.match(empty, /ui-catalog-thumbnail-brand/);
    assert.doesNotMatch(empty, /data-catalog-thumbnail-image/);
    const dedicated = render(component, {
      items: [{ ...item, id: "one", imageUrl: "/dedicated.jpg" }],
    });
    assert.match(
      dedicated,
      /data-catalog-thumbnail-image="true"[^>]*src="\/dedicated.jpg"/,
    );
    assert.match(dedicated, /ui-catalog-thumbnail-brand/);
  }
});

test("public cards with matching slugs load each selected listing by ID", async (t) => {
  const fixtures = new Map();
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = /\/(?:packages|services)\/.+$/.exec(
      new URL(url).pathname,
    )?.[0];
    assert.ok(fixtures.has(path), `Unexpected catalog lookup: ${path}`);

    return Response.json(fixtures.get(path));
  });

  const browser = new Window();

  try {
    for (const [collection, component, listing, load] of [
      ["packages", publicCards.PackageCards, packageItem, loadPackage],
      ["services", publicCards.ServiceCards, service, loadService],
    ]) {
      const items = [
        { ...listing, id: "first-id", name: "First Organizer Listing" },
        { ...listing, id: "second-id", name: "Second Organizer Listing" },
      ];

      for (const item of items) fixtures.set(`/${collection}/${item.id}`, item);

      fixtures.set(`/${collection}/slug/${listing.slug}`, items[0]);

      browser.document.body.innerHTML = render(component, { items });
      const links = [...browser.document.querySelectorAll("a")];
      assert.equal(links.length, items.length);

      for (const [index, link] of links.entries()) {
        const expected = items[index];
        const url = new URL(link.getAttribute("href"), "https://example.test");
        assert.equal(url.pathname, `/${collection}/${listing.slug}`);
        const catalogId = url.searchParams.get("catalogId");
        assert.equal(catalogId, expected.id);
        const selected = await load(listing.slug, catalogId);
        assert.deepEqual(selected, expected);
      }

      assert.deepEqual(await load(listing.slug), items[0]);
    }
  } finally {
    await browser.happyDOM.close();
  }
});

test("package detail lists structured contents, add-ons and a de-duplicated gallery", () => {
  const item = {
    ...packageItem,
    name: "Classic Debut",
    eventType: "Debut",
    durationMinutes: 240,
    defaultDownPaymentMinor: 2000000,
    venueId: "v",
    venueIsOptional: true,
    imageUrl: "/images/cover.jpg",
    gallery: [
      { id: "a", url: "/images/cover.jpg" },
      { id: "b", url: "/images/hall.jpg" },
    ],
    contents: {
      inclusions: [
        { type: "item", name: "Banquet chairs", quantity: 100, unit: "item" },
        { type: "note", text: "Includes a birthday toast." },
      ],
      exclusions: ["Fireworks"],
    },
    services: [
      {
        serviceId: "s",
        name: "Dinner catering",
        slug: "dinner",
        imageUrl: null,
        includedPax: 100,
        includedMinutes: null,
        allowExtraGuests: true,
        allowExtraHours: false,
        extraPaxRateMinor: null,
        extraHourRateMinor: null,
        sortOrder: 0,
        standalone: {
          pricingMode: "base_excess",
          basePriceMinor: 400000,
          rateUnit: null,
          includedPax: 30,
          includedMinutes: null,
          extraPaxRateMinor: 5000,
          extraHourRateMinor: null,
        },
      },
    ],
    details: {
      inclusions: [
        {
          type: "service",
          serviceId: "s",
          pax: 100,
          name: "Dinner catering",
          slug: "dinner",
        },
      ],
      venue: {
        id: "v",
        name: "Grand Ballroom",
        slug: "grand-ballroom",
        location: "New entrance",
        locationPin: { latitude: 14.1, longitude: 120.9 },
      },
    },
    addons: [
      { id: "g", label: "Extra guest", unit: "guest", priceMinor: 85000 },
    ],
  };
  const html = render(content.PackageDetail, { item });
  assert.match(html, /class="catalog-package-cards"/);

  for (const pattern of [
    /18th birthday package/,
    /Classic <em>Debut<\/em>/,
    /4 hours/,
    /₱20,000 down payment/,
    /Grand Ballroom/,
    /New entrance.*Show map/s,
    /100 guests/,
    /Banquet chairs/,
    /100 items/,
    /Includes a birthday toast/,
    /What’s excluded/,
    /Fireworks/,
    /Optional add-ons/,
    /₱850 per Pax/,
    /aria-label="Increase Extra guest"/,
    /Estimated total/,
    /1 \/ 2/,
    /Back to top/,
  ])
    assert.match(html, pattern);

  assert.doesNotMatch(html, /aria-label="Page sections"/);

  // The estimate action only exists when the page can actually book.
  assert.doesNotMatch(html, /Inquire with this estimate/);
  assert.match(
    render(content.PackageDetail, {
      item,
      bookingAction: (choices, renderActions) => {
        assert.equal(choices.collection, "packages");

        return renderActions(
          createElement("a", { href: "/book" }, "Book now"),
          createElement("button", null, "Inquire with this estimate"),
        );
      },
    }),
    /Inquire with this estimate/,
  );

  const preview = render(content.PackageDetail, { item, preview: true });
  assert.match(preview, /Dinner catering/);
  assert.doesNotMatch(
    preview,
    /aria-label="Page sections"|Back to top|href="\/services/,
  );
});

test("package service cards show resolved terms and rate-only prices", () => {
  const standalone = {
    pricingMode: "base_excess",
    rateUnit: null,
    basePriceMinor: 400000,
    includedPax: 30,
    includedMinutes: 120,
    extraPaxRateMinor: 5000,
    extraHourRateMinor: 150000,
  };
  const row = {
    serviceId: "s",
    name: "Photo booth",
    slug: "photo",
    imageUrl: null,
    useStandaloneConfig: false,
    pricingMode: "base_excess",
    rateUnit: null,
    basePriceMinor: 400000,
    includedPax: 50,
    includedMinutes: 180,
    allowExtraGuests: true,
    extraPaxRateMinor: 5000,
    allowExtraHours: true,
    extraHourRateMinor: 120000,
    sortOrder: 0,
    standalone,
  };
  const html = render(content.PackageDetail, {
    item: { ...packageItem, services: [row] },
  });

  for (const pattern of [/50 guests included/, /₱1,200/])
    assert.match(html, pattern);

  const checked = render(content.PackageDetail, {
    item: { ...packageItem, services: [{ ...row, useStandaloneConfig: true }] },
  });
  assert.match(checked, /30 guests included/);
  assert.match(checked, /₱50/);
  assert.doesNotMatch(checked, /<del>30 guests|<del>2 hours|<del>₱1,500/);
  const own = render(content.PackageDetail, {
    item: {
      ...packageItem,
      services: [
        {
          ...row,
          basePriceMinor: 2500000,
          includedPax: 50,
          includedMinutes: 300,
          extraPaxRateMinor: 50000,
          extraHourRateMinor: 1000000,
        },
      ],
    },
  });
  assert.doesNotMatch(own, /₱25,000/);
  assert.match(own, /50 guests included/);
  assert.match(own, /₱500/);
  assert.match(own, /₱10,000/);
  const disabled = render(content.PackageDetail, {
    item: {
      ...packageItem,
      services: [{ ...row, allowExtraGuests: false, extraPaxRateMinor: null }],
    },
  });
  assert.doesNotMatch(disabled, /extra guest|Photo booth: Additional guests/i);

  const ordered = render(content.PackageDetail, {
    item: {
      ...packageItem,
      services: [
        { ...row, name: "Second", sortOrder: 2 },
        { ...row, serviceId: "first", name: "First", sortOrder: 1 },
      ],
    },
  });
  assert.ok(ordered.indexOf("First") < ordered.indexOf("Second"));
  const fewer = render(content.PackageDetail, {
    item: { ...packageItem, services: [{ ...row, includedPax: 20 }] },
  });
  assert.match(fewer, /20 guests included/);
  const rate = render(content.PackageDetail, {
    item: {
      ...packageItem,
      services: [
        {
          ...row,
          standalone: {
            ...standalone,
            pricingMode: "rate",
            rateUnit: "pax",
            basePriceMinor: 30000,
            includedPax: null,
            includedMinutes: null,
          },
          pricingMode: "rate",
          rateUnit: "pax",
          basePriceMinor: 30000,
          extraPaxRateMinor: null,
          allowExtraHours: false,
          extraHourRateMinor: null,
          includedMinutes: null,
        },
      ],
    },
  });
  assert.match(rate, /₱300 .*extra guest/);
});

test("service detail estimates a per-guest rate without a minimum", () => {
  const html = render(content.ServiceDetail, {
    item: {
      ...service,
      category: "catering",
      providerType: "in_house",
      pricingMode: "rate",
      rateUnit: "pax",
      basePriceMinor: 65000,
      minimumLeadDays: 7,
    },
  });

  for (const pattern of [
    /Catering service/,
    /<strong>₱650<\/strong><span>per guest<\/span>/,
    /7 days’ notice/,
    /In-house/,
    /Book at least 7 days ahead/,
    /1 guest × ₱650/,
  ])
    assert.match(html, pattern);

  assert.doesNotMatch(html, /Minimum|Up to \d/);
});

test("venue detail shows access, house rules and an overtime estimate", () => {
  const html = render(content.VenueDetail, {
    item: {
      name: "The Grand Ballroom",
      description: "A bright hall",
      location: "Cebu City",
      maxGuests: 180,
      fixedPricePesos: 45000,
      includedMinutes: 300,
      overtimeRateMinor: 450000,
      setupMinutes: 90,
      cleanupMinutes: 60,
      houseRules: [{ title: "Curfew", rule: "Music ends at 10 PM" }],
    },
  });

  for (const pattern of [
    /Event venue/,
    /Cebu City/,
    /Up to 180 guests/,
    /5 hours included/,
    /₱45,000/,
    /90 minutes/,
    /₱4,500 per hour/,
    /Curfew/,
    /Music ends at 10 PM/,
    /aria-label="Increase Extra hours"/,
    /₱45,000 \+ 0 × ₱4,500 overtime/,
  ])
    assert.match(html, pattern);
});

test("venue location renders only confirmed maps and stays ahead of access", () => {
  const item = {
    name: "Hall",
    description: "",
    location: "Cebu",
    locationPin: { latitude: 10.3, longitude: 123.9 },
    setupMinutes: 30,
  };
  const html = render(content.VenueDetail, { item });
  assert.match(html, /Map of venue location/);
  assert.match(
    html,
    />Location<.*Cebu.*Map of venue location.*Access &amp; overtime/s,
  );
  assert.equal((html.match(/Cebu/g) || []).length, 1);
  assert.doesNotMatch(
    render(content.VenueDetail, { item: { ...item, location: null } }),
    /Map of venue location/,
  );
  assert.doesNotMatch(
    render(content.VenueDetail, { item: { ...item, locationPin: null } }),
    /Map of venue location/,
  );
  const preview = render(content.VenueDetail, {
    preview: true,
    item: { ...item, setupMinutes: null },
  });
  assert.match(preview, />Location<.*Cebu.*Map of venue location/s);
  assert.doesNotMatch(preview, /Access &amp; overtime/);
});

test("landing previews keep each organizer’s links and cap offerings at five", async () => {
  const { landingPreview } = await server.ssrLoadModule(
    "/src/lib/services/catalog/landing-preview.ts",
  );

  const catalogs = ["first", "second"].map((slug) => ({
    organizer: { slug, name: slug },
    items: ["packages", "services", "venues", "showcases"].flatMap(
      (collection) =>
        Array.from({ length: 6 }, (_, i) => ({
          collection,
          name: "Listing " + i,
          slug: "listing-" + i,
          maxGuests: 24,
          pricePesos: 20000,
        })),
    ),
  }));

  for (const { collection, entries } of landingPreview(catalogs)) {
    assert.equal(entries.length, collection === "showcases" ? 3 : 5);
    assert.equal(
      new Set(entries.map((item) => item.href)).size,
      entries.length,
    );
    entries.forEach((entry, index) => {
      const slug = index % 2 ? "second" : "first";
      assert.equal(entry.organizer, slug);
      assert.ok(entry.href.startsWith(`/o/${slug}/${collection}/`));
    });
  }
});

test("a storefront with a single category keeps organizer details and never advertises missing packages", async () => {
  const { OrganizerStorefront } = await server.ssrLoadModule(
    "/src/components/public/site/OrganizerStorefront.tsx",
  );
  const organizer = {
    slug: "local-events",
    name: "Local Events",
    id: "local-events",
  };
  const props = {
    catalog: {
      organizer,
      items: [
        {
          collection: "venues",
          slug: "courtyard",
          name: "Courtyard",
          maxGuests: 80,
        },
      ],
    },
    details: {
      introduction: "An outdoor space.",
      primaryContact: { type: "email", value: "events@example.test" },
      serviceArea: "Quezon City",
      inquiryHours: "Weekdays",
      socialLinks: [
        { label: "Portfolio", url: "https://example.test/portfolio" },
      ],
      officeAddress: "The courtyard",
    },
    listing: null,
    unavailable: false,
    resume: false,
  };
  const html = render(OrganizerStorefront, props);
  assert.match(html, /Explore our venues/);
  assert.match(html, /href="#venues"/);
  assert.match(html, /href="\/o\/local-events\/venues\/courtyard"/);
  assert.doesNotMatch(html, /View packages|All packages|Our work/);
  assert.equal(html.split("An outdoor space.").length, 2);
  const footer = html.slice(html.indexOf("<footer"));

  for (const text of [
    "organizer-contact",
    "events@example.test",
    "Weekdays",
    "Quezon City",
    "Portfolio",
    "The courtyard",
  ])
    assert.ok(footer.includes(text), text);

  const empty = render(OrganizerStorefront, {
    ...props,
    catalog: { organizer, items: [] },
    details: null,
  });
  assert.doesNotMatch(
    empty,
    /organizer-contact|Our catalog|Our work|href="#about"/,
  );
  assert.match(empty, /Plan a custom event/);
  assert.match(empty, /Explore SALIKHA organizers/);
});
