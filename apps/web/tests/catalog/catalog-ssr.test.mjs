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
  canvas,
  publicDetails,
  publicPackage,
  publicCards,
  ui,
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
  canvas = await server.ssrLoadModule(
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
  ui = await server.ssrLoadModule(
    "/@fs" +
      fileURLToPath(
        new URL(
          "../../../../packages/ui/src/organisms/CatalogCanvas.tsx",
          import.meta.url,
        ),
      ),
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

  for (const type of ["", "hourly"]) {
    const filters = nativeFilters(
      `pricingType=${type}&priceRangeType=fixed&minPricePesos=0&maxPricePesos=5000`,
    );
    assert.equal(filters.minPricePesos, undefined);
    assert.equal(filters.maxPricePesos, undefined);
    assert.equal(filters.pricingType, type ? "base_excess" : undefined);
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

const video = (id, autoplay) => ({
  id,
  type: "video",
  x: 0,
  y: 5,
  w: 6,
  h: 5,
  markdown: "",
  media: { kind: "video", source: "upload", url: "/v1/catalog-media/video" },
  alt: "",
  caption: "Film caption",
  autoplay,
});

const photo = {
  id: "photo",
  type: "photo",
  x: 0,
  y: 0,
  w: 6,
  h: 5,
  markdown: "",
  media: { kind: "image", source: "sample", url: "/images/wedding.jpg" },
  alt: "Table setting",
  caption: "Photo caption",
  autoplay: false,
};

const markdown = {
  id: "markdown",
  type: "markdown",
  x: 6,
  y: 0,
  w: 6,
  h: 5,
  media: null,
  alt: "",
  caption: "",
  autoplay: false,
  markdown:
    "# Heading\n\n*italic* and **bold**\n\n- First item\n- Second item\n\n[Safe link](https://example.com)\n\n| Name | Value |\n| --- | --- |\n| One | Two |\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1))",
};

const sections = [
  {
    id: "section",
    title: "A section",
    widgets: [photo, markdown, video("on", true), video("off", false)],
  },
];

const packageItem = {
  name: "Celebration",
  description: "Package summary",
  maxGuests: 120,
  price: { kind: "fixed", currency: "PHP", amountMinor: 125000 },
  sections,
  slug: "celebration",
};

const service = {
  name: "Catering",
  description: "Service **summary**",
  hourlyRatePesos: 321,
  fixedPricePesos: null,
  includedHours: null,
  sections,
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
    render(canvas.PackageDetail, { item: packageItem, bookingAction: action }),
  );

  for (const value of [
    "Celebration",
    "Package summary",
    "Up to 120 guests",
    "Book now",
  ])
    assert.ok(actual.includes(value), value);

  assert.match(actual, /1,250/);
  assert.doesNotMatch(actual, /Package services|Included|Optional/);
});
test("public service renders its structured detail and metadata", () => {
  const serviceHtml = render(publicDetails.PublicServiceDetail, {
    item: service,
  });
  assert.equal(serviceHtml, render(canvas.ServiceDetail, { item: service }));
  assert.match(serviceHtml, /321/);
  assert.match(serviceHtml, /<strong>summary<\/strong>/);
});
test("catalog details never render legacy canvas sections", () => {
  for (const [component, item] of [
    [publicPackage.PublicPackageDetail, packageItem],
    [publicDetails.PublicServiceDetail, service],
  ]) {
    const html = render(component, {
      item: {
        ...item,
        sections: [
          ...sections,
          { id: "links", title: "Explore", widgets: [serviceWidget] },
        ],
      },
    });

    assert.doesNotMatch(
      html,
      /A section|Explore|Heading|Photo caption|Film caption|Photo booth|<video|ui-catalog-(canvas|section|widget)/,
    );
  }
});

test("SSR renders complete sanitized Markdown in the service description", () => {
  const html = render(publicDetails.PublicServiceDetail, {
    item: { ...service, description: markdown.markdown },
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

test("shared videos keep controls and mute only when they autoplay", () => {
  const [on, off] = ["on", "off"].map((id) =>
    render(ui.CatalogWidgetContent, { widget: video(id, id === "on") }),
  );

  assert.match(on, /controls=""/);
  assert.match(on, /autoPlay=""/);
  assert.match(on, /muted=""/);
  assert.match(on, /playsInline=""/);
  assert.match(off, /controls=""/);
  assert.doesNotMatch(off, /autoPlay=|muted=/);
  assert.match(off, /playsInline=""/);
});

test("editing media retains caption and suppresses autoplay without suppressing controls", () => {
  const html = render(ui.CatalogWidgetContent, {
    widget: video("on", true),
    editor: true,
  });
  assert.match(html, /controls=""/);
  assert.match(html, /playsInline=""/);
  assert.doesNotMatch(html, /autoPlay=|muted=/);
  assert.match(html, /Film caption/);
  const image = render(ui.CatalogWidgetContent, {
    widget: photo,
    editor: true,
  });
  assert.match(image, /alt="Table setting"/);
  assert.match(image, /Photo caption/);
});

test("private package canvas retains description without a booking action", () => {
  const html = render(canvas.PackageDetail, {
    item: packageItem,
  });
  assert.match(html, /Package summary/);
  assert.doesNotMatch(
    html,
    /Package services|Catering · Included|Music · Optional|Book now/,
  );
  assert.match(html, /Up to 120 guests/);
});

test("fixed service renders its price, included hours and excess billing terms", () => {
  const item = {
    ...service,
    fixedPricePesos: 6000,
    includedHours: 6,
    hourlyRatePesos: 800,
  };
  const html = render(publicDetails.PublicServiceDetail, { item });
  assert.equal(html, render(canvas.ServiceDetail, { item }));
  assert.match(html, /<strong>₱6,000<\/strong><span>for 6 hours<\/span>/);
  assert.match(html, /Extra hour<\/dt><dd>₱800 per hour/);
  assert.match(html, /Estimate your total/);
  assert.doesNotMatch(html, /round up/);
  const single = render(canvas.ServiceDetail, {
    item: { ...item, includedHours: 1 },
  });
  assert.match(single, /for 1 hour</);
});

test("legacy null service rate renders safely", () => {
  const serviceHtml = render(publicDetails.PublicServiceDetail, {
    item: { ...service, hourlyRatePesos: null },
  });
  assert.match(serviceHtml, /Rate on request/);
});

test("empty media has meaningful fallback and Markdown requests light mode", () => {
  for (const [type, message] of [
    ["photo", "Add a photo"],
    ["video", "Add a video"],
  ]) {
    const html = render(ui.CatalogWidgetContent, {
      widget: { ...photo, type, media: null },
    });
    assert.ok(html.includes(message));
    assert.doesNotMatch(html, /<img|<video/);
  }

  const html = render(markdownUi.Markdown, { source: "**Light content**" });
  assert.match(html, /data-color-mode="light"/);
  assert.match(html, /<strong>Light content<\/strong>/);
});

test("an editor media chooser retains the shared caption", () => {
  const html = render(ui.CatalogWidgetContent, {
    widget: { ...photo, media: null },
    editor: true,
    mediaPlaceholder: createElement(
      "button",
      { type: "button", className: "ui-catalog-empty" },
      "Choose photo",
    ),
  });
  assert.match(html, /<button[^>]*>Choose photo<\/button>/);
  assert.match(html, /Photo caption/);
  assert.doesNotMatch(html, /<img/);
});

const serviceWidget = {
  ...photo,
  id: "service-widget",
  type: "service",
  media: null,
  caption: "Ask us about a photo booth for your event.",
  serviceId: "photo-booth",
  service: {
    id: "photo-booth",
    slug: "photo-booth",
    name: "Photo booth",
    description: "Portraits for your guests",
    imageUrl: "/images/wedding.jpg",
  },
};

test("linked service cards keep their link, caption and image", () => {
  const card = render(ui.CatalogWidgetContent, { widget: serviceWidget });
  assert.match(card, /Photo booth/);
  assert.match(card, /Portraits for your guests/);
  assert.match(card, /href="\/services\/photo-booth"/);
  assert.match(card, /Ask us about a photo booth for your event/);
  assert.match(card, /src="\/images\/wedding.jpg"/);
  assert.doesNotMatch(card, /₱|\b(?:PHP|hour|rate|price)\b/i);
});

test("service card uses one whole-card action for public and workspace contexts", () => {
  const publicCard = render(ui.CatalogWidgetContent, { widget: serviceWidget });
  assert.match(
    publicCard,
    /<a\b[^>]*href="\/services\/photo-booth"[^>]*>[\s\S]*<img[\s\S]*Photo booth[\s\S]*Portraits for your guests[\s\S]*Ask us about[\s\S]*<\/a>/,
  );
  assert.equal((publicCard.match(/<a\b/g) ?? []).length, 1);

  const workspaceCard = render(ui.CatalogWidgetContent, {
    widget: serviceWidget,
    onOpenService: () => {},
  });

  assert.match(
    workspaceCard,
    /<button\b[^>]*type="button"[^>]*>[\s\S]*<img[\s\S]*Photo booth[\s\S]*Ask us about[\s\S]*<\/button>/,
  );
  assert.doesNotMatch(workspaceCard, /<a\b/);
});

test("service editor content has no nested link and preserves captions and unavailable states", () => {
  const html = render(ui.CatalogWidgetContent, {
    widget: serviceWidget,
    editor: true,
  });
  assert.match(html, /Photo booth/);
  assert.match(html, /Ask us about/);
  assert.doesNotMatch(html, /<a\b|<button\b/);
  const unavailable = render(ui.CatalogWidgetContent, {
    widget: { ...serviceWidget, service: null },
  });
  assert.match(unavailable, /This service is unavailable/);
  assert.doesNotMatch(unavailable, /Photo booth|<a\b|<button\b|<img\b/);
  const empty = render(ui.CatalogWidgetContent, {
    widget: { ...serviceWidget, service: null, serviceId: null },
    editor: true,
    servicePlaceholder: createElement(
      "button",
      { type: "button" },
      "Choose a service",
    ),
  });
  assert.match(empty, /<button[^>]*>Choose a service<\/button>/);
  assert.match(empty, /Ask us about/);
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

const packageWidget = {
  ...photo,
  id: "package-widget",
  type: "package",
  media: null,
  caption: "Explore this arrangement with our team.",
  packageId: "celebration",
  package: {
    id: "celebration",
    slug: "celebration",
    name: "Celebration package",
    description: "A thoughtful setting for your celebration",
    imageUrl: "/images/wedding.jpg",
  },
};

test("linked package cards keep their link without prices or inclusion claims", () => {
  const card = render(ui.CatalogWidgetContent, { widget: packageWidget });
  assert.match(card, /Celebration package/);
  assert.match(card, /A thoughtful setting for your celebration/);
  assert.match(card, /href="\/packages\/celebration"/);
  assert.match(card, /Explore this arrangement with our team/);
  assert.match(card, /src="\/images\/wedding.jpg"/);
  assert.doesNotMatch(card, /Included|Optional|additional charge/);
  assert.doesNotMatch(card, /₱|\b(?:PHP|hour|rate|price)\b/i);
});
test("package cards use a single whole-card action and inert editor or unavailable content", () => {
  const publicCard = render(ui.CatalogWidgetContent, { widget: packageWidget });
  assert.match(
    publicCard,
    /<a\b[^>]*href="\/packages\/celebration"[^>]*>[\s\S]*<img[\s\S]*Celebration package[\s\S]*Explore this arrangement[\s\S]*<\/a>/,
  );
  assert.equal((publicCard.match(/<a\b/g) ?? []).length, 1);

  const workspace = render(ui.CatalogWidgetContent, {
    widget: packageWidget,
    onOpenPackage: () => {},
  });

  assert.match(
    workspace,
    /<button\b[^>]*aria-label="View package: Celebration package"/,
  );
  assert.doesNotMatch(workspace, /<a\b/);

  const editor = render(ui.CatalogWidgetContent, {
    widget: packageWidget,
    editor: true,
    onOpenPackage: () => {},
  });

  assert.doesNotMatch(editor, /<a\b|<button\b/);
  const unavailable = render(ui.CatalogWidgetContent, {
    widget: { ...packageWidget, package: null },
  });
  assert.match(unavailable, /This package is unavailable/);
  assert.doesNotMatch(unavailable, /<a\b|<button\b/);
  assert.match(
    render(ui.CatalogWidgetContent, {
      widget: { ...packageWidget, package: null, packageId: null },
    }),
    /Choose a package/,
  );
  assert.doesNotMatch(
    render(ui.CatalogWidgetContent, {
      widget: {
        ...packageWidget,
        package: { ...packageWidget.package, imageUrl: null },
      },
    }),
    /<img/,
  );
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
                pricePesos: 1500,
                hourlyRatePesos: 1000,
                includedHours: 2,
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

      if (collection !== "showcases") assert.match(html, /Up to 45 guests/);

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

test("service listing prices read structured terms before legacy fields", async () => {
  const { organizerListingPrice } = await server.ssrLoadModule(
    "/src/lib/utils/catalog/organizer-catalog.ts",
  );

  const price = (pricing, legacy) =>
    organizerListingPrice({
      collection: "services",
      pricePesos: null,
      hourlyRatePesos: null,
      includedHours: null,
      ...legacy,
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
    "₱6,000 for 50 guests or 4 hours",
  );
  assert.equal(price({ ...base, extraHourRateMinor: 600000 }), "₱6,000 / hour");
  assert.equal(price(undefined, { hourlyRatePesos: 800 }), "₱800 / hour");
  assert.equal(price(undefined), "Rate on request");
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

  const reference = render(ui.CatalogWidgetContent, {
    widget: {
      ...serviceWidget,
      service: { ...serviceWidget.service, imageUrl: null },
    },
  });
  assert.match(reference, /ui-catalog-thumbnail-brand/);
  assert.doesNotMatch(reference, /data-catalog-thumbnail-image/);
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
        { type: "service", service_id: "s", pax: 100 },
        { type: "item", name: "Banquet chairs", quantity: 100, unit: "item" },
        { type: "note", text: "Includes a birthday toast." },
      ],
      exclusions: ["Fireworks"],
    },
    details: {
      inclusions: [
        {
          type: "service",
          serviceId: "s",
          name: "Dinner catering",
          slug: "dinner",
        },
      ],
      venue: { id: "v", name: "Grand Ballroom", slug: "grand-ballroom" },
    },
    addons: [
      { id: "g", label: "Extra guest", unit: "guest", priceMinor: 85000 },
    ],
  };
  const html = render(canvas.PackageDetail, { item });

  for (const pattern of [
    /18th birthday package/,
    /Classic <em>Debut<\/em>/,
    /4 hours/,
    /₱20,000 down payment/,
    /Grand Ballroom/,
    /Optional venue/,
    /href="\/services\/dinner\?catalogId=s"/,
    /100 guests/,
    /Banquet chairs/,
    /100 items/,
    /Includes a birthday toast/,
    /What’s excluded/,
    /Fireworks/,
    /Optional add-ons/,
    /₱850 per guest/,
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
    render(canvas.PackageDetail, {
      item,
      bookingAction: createElement("a", { href: "/book" }, "Book now"),
    }),
    /Inquire with this estimate/,
  );

  const preview = render(canvas.PackageDetail, { item, preview: true });
  assert.match(preview, /Dinner catering/);
  assert.doesNotMatch(
    preview,
    /aria-label="Page sections"|Back to top|href="\/services/,
  );
});

test("service detail estimates a per-guest rate from the minimum", () => {
  const html = render(canvas.ServiceDetail, {
    item: {
      ...service,
      category: "catering",
      providerType: "in_house",
      pricingMode: "rate",
      rateUnit: "pax",
      basePriceMinor: 65000,
      minimumPax: 50,
      minimumLeadDays: 7,
    },
  });

  for (const pattern of [
    /Catering service/,
    /<strong>₱650<\/strong><span>per guest<\/span>/,
    /7 days’ notice/,
    /In-house/,
    /Book at least 7 days ahead/,
    /50 guests × ₱650/,
    /₱32,500/,
  ])
    assert.match(html, pattern);
});

test("venue detail shows access, house rules and an overtime estimate", () => {
  const html = render(canvas.VenueDetail, {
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

test("unavailable shared service preserves package-owned included terms", () => {
  const widget = {
    ...serviceWidget,
    service: null,
    serviceTerms: { includedHours: 6, hourlyRatePesos: 1250 },
  };
  const html = render(ui.CatalogWidgetContent, {
    widget,
    includedService: true,
  });
  assert.match(html, /This service is unavailable/);
  assert.match(html, /Included · 6 hours included · ₱1,250 \/ additional hour/);
});
