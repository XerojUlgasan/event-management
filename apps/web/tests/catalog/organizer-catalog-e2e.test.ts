import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  expect,
  test,
  type Locator,
  type Page,
  type Response,
} from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const photoPaths = ["wedding.jpg", "dinner.jpg"].map((file) =>
  fileURLToPath(new URL(`../../public/images/${file}`, import.meta.url)),
);

type Organizer = { id: string; slug: string; role: string; isPublic: boolean };

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const signInResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = await signInResponse;
  expect(login.ok()).toBe(true);
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));

  return new URL("../", login.url());
}

async function signInOrganizer(page: Page, email: string, slug: string) {
  const api = await signIn(page, email);
  const session = await page.request.get(new URL("me", api).href);
  expect(session.ok()).toBe(true);
  const profile = (await session.json()) as {
    organizerMemberships: Organizer[];
  };

  const organizer = profile.organizerMemberships.find(
    (membership) => membership.slug === slug,
  );

  expect(organizer?.role).toBe("admin");
  // Public page assertions below need a published storefront.
  expect(organizer?.isPublic).toBe(true);

  return { api, organizer: organizer! };
}

const logout = (page: Page, api: URL) =>
  page.request.post(new URL("auth/logout", api).href).catch(() => {});

const cardFor = (page: Page, name: string) =>
  page.locator("article").filter({ has: page.getByRole("heading", { name }) });

const selectListing = (page: Page, name: string) =>
  page
    .getByRole("group", { name: "Listings", exact: true })
    .getByRole("button")
    .filter({ hasText: name })
    .click();

const showActions = (card: Locator) =>
  card.getByRole("button", { name: /^More actions for / }).click();

const written = (page: Page, method: "POST" | "PUT" | "GET", path: string) =>
  page.waitForResponse(
    (response: Response) =>
      response.request().method() === method &&
      new URL(response.url()).pathname === path,
  );

/** Every photo must have decoded, so a broken media URL fails the check. */
async function expectPhotosLoaded(gallery: Locator, count: number) {
  await expect(gallery.locator("img")).not.toHaveCount(0);
  await expect(
    gallery.getByRole("button", { name: /^Show photo / }),
  ).toHaveCount(count);

  for (const image of await gallery.locator("img").all()) {
    await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        image.evaluate((node) => (node as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
  }
}

async function addPhotos(editor: Locator, name: string) {
  await editor.getByLabel("Choose photos").setInputFiles(photoPaths);
  const strip = editor.getByRole("group", { name: "Photos", exact: true });
  await expect(
    strip.getByRole("button", { name: `Photo 1: ${name} photo 1 (cover)` }),
  ).toBeVisible();
  await expect(
    strip.getByRole("button", { name: `Photo 2: ${name} photo 2` }),
  ).toBeVisible();
}

test("organizer selects a listing, opens the add menu and compares category cards", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { api, organizer } = await signInOrganizer(
    page,
    fixtures.organizerAdminEmails.amac,
    "styled-by-amac",
  );

  try {
    await page.goto(`/app/organizers/${organizer.id}/catalog`);
    const catalog = page.getByRole("region", { name: "Catalog listings" });
    await expect(
      page.getByRole("heading", { name: "Catalog", exact: true }),
    ).toHaveCount(1);
    const rows = catalog.getByRole("group", { name: "Listings", exact: true });
    const card = catalog.getByRole("article");
    const second = rows.getByRole("button").nth(1);
    await second.click();
    await expect(second).toHaveAttribute("aria-pressed", "true");
    await expect(card).toHaveCount(1);
    await expect(card.getByRole("heading")).toHaveText(
      await second.locator("strong").innerText(),
    );
    expect((await rows.boundingBox())!.x).toBeLessThan(
      (await card.boundingBox())!.x,
    );

    const add = catalog.getByRole("button", {
      name: "Add listing",
      exact: true,
    });
    const menu = catalog.getByRole("group", { name: "Add listing options" });
    await add.press("ArrowDown");
    await expect(menu.getByRole("button").first()).toBeFocused();
    await page.keyboard.press("End");
    await expect(menu.getByRole("button").last()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(add).toBeFocused();
    await add.click();
    await catalog
      .getByRole("heading", { name: "Catalog", exact: true })
      .click();
    await expect(menu).toBeHidden();

    for (const type of ["Package", "Service", "Venue", "Showcase"]) {
      await add.click();
      await menu
        .getByRole("button", { name: `Add ${type.toLowerCase()}` })
        .click();
      const dialog = page.getByRole("dialog", { name: `${type} editor` });
      await expect(dialog).toBeVisible();
      await page.setViewportSize({ width: 320, height: 680 });
      const actions = dialog.locator(".pes-actions").getByRole("button");
      await expect(actions).toHaveCount(3);

      for (const action of await actions.all()) {
        await expect(action).toBeInViewport({ ratio: 1 });
        expect((await action.boundingBox())!.width).toBeGreaterThanOrEqual(40);
      }

      await page.setViewportSize({ width: 1440, height: 1000 });
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(add).toBeFocused();
    }

    const tabs = catalog.getByRole("group", { name: "Catalog categories" });

    for (const name of ["Packages", "Services", "Venues", "Showcases"]) {
      await tabs.getByRole("button", { name, exact: true }).click();
      await expect(rows).toBeHidden();
      await expect(card.first()).toBeVisible();

      const dimensions = await card.evaluateAll((cards: HTMLElement[]) =>
        cards.map((el) => {
          const media = el
            .querySelector(".ui-listing-card-media")!
            .getBoundingClientRect();
          const title = el.querySelector("h2")!.getBoundingClientRect();

          return {
            height: el.offsetHeight,
            width: el.offsetWidth,
            sideBySide: media.right <= title.left,
          };
        }),
      );

      expect(
        dimensions.every(
          (d) =>
            d.sideBySide &&
            d.height === dimensions[0]!.height &&
            d.width === dimensions[0]!.width,
        ),
      ).toBe(true);
    }

    const status = catalog.getByRole("combobox", {
      name: "Publication status",
    });
    const drafts = await card
      .filter({ has: page.getByText("Draft", { exact: true }) })
      .count();
    await status.selectOption("draft");

    if (drafts) {
      await expect(card).toHaveCount(drafts);
      await expect(
        catalog
          .getByText("Published", { exact: true })
          .filter({ visible: true }),
      ).toHaveCount(0);
      await status.selectOption("all");
    } else {
      await expect(
        catalog.getByRole("heading", { name: "No draft showcases" }),
      ).toBeVisible();
      await catalog.getByRole("button", { name: "Show all statuses" }).click();
      await expect(status).toBeFocused();
    }

    await expect(card.first()).toBeVisible();
  } finally {
    await logout(page, api);
  }
});

test.describe("phone catalog", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("tapping a listing title opens just that row, then collapses it", async ({
    page,
  }) => {
    const { api, organizer } = await signInOrganizer(
      page,
      fixtures.organizerAdminEmails.amac,
      "styled-by-amac",
    );

    try {
      await page.goto(`/app/organizers/${organizer.id}/catalog`);
      const catalog = page.getByRole("region", { name: "Catalog listings" });
      const category = catalog.getByRole("combobox", {
        name: "Category",
        exact: true,
      });
      const status = catalog.getByRole("combobox", {
        name: "Publication status",
      });
      const rows = catalog.getByRole("group", {
        name: "Listings",
        exact: true,
      });
      const titles = rows
        .getByRole("button")
        .filter({ has: page.locator("strong") });
      const detail = rows.getByRole("article");
      await expect(titles.first()).toHaveAttribute("aria-expanded", "true");
      await titles.first().locator("strong").tap();
      await expect(detail).toHaveCount(0);
      await titles.last().locator("strong").tap();
      await expect(detail).toHaveCount(1);
      await expect(detail).toBeInViewport({ ratio: 0.99 });
      await titles.last().locator("strong").tap();
      await expect(detail).toHaveCount(0);
      await category.selectOption("packages");
      await titles.first().locator("strong").tap();
      await expect(titles.first()).toHaveAttribute("aria-expanded", "true");
      await titles.nth(1).locator("strong").tap();
      await expect(titles.first()).toHaveAttribute("aria-expanded", "false");
      await expect(titles.nth(1)).toHaveAttribute("aria-expanded", "true");
      await expect(detail).toHaveCount(1);
      await titles.nth(1).locator("strong").tap();
      await expect(detail).toHaveCount(0);

      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const left = (await category.boundingBox())!;
        const right = (await status.boundingBox())!;
        expect(Math.abs(left.width - right.width)).toBeLessThan(1);
        expect(left.height).toBe(right.height);
        expect(left.height).toBeGreaterThanOrEqual(44);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
      }

      await category.selectOption("all");
      const add = catalog.getByRole("button", {
        name: "Add listing",
        exact: true,
      });
      await add.tap();
      const menu = catalog.getByRole("group", { name: "Add listing options" });
      await expect(menu.getByRole("button")).toHaveCount(4);
      const anchor = (await add.boundingBox())!;
      const dropdown = (await menu.boundingBox())!;
      expect(dropdown.y).toBeGreaterThanOrEqual(anchor.y + anchor.height);
      expect(dropdown.x + dropdown.width).toBeLessThanOrEqual(320);
      await add.tap();
      await expect(menu).toBeHidden();
    } finally {
      await logout(page, api);
    }
  });
});

test("organizer creates, edits, cancels and recovers a package from Organizer Catalog", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const { api, organizer } = await signInOrganizer(
    page,
    fixtures.organizerAdminEmails.amac,
    "styled-by-amac",
  );
  const headers = { "X-Organizer-Slug": organizer.slug };
  const catalogUrl = `/app/organizers/${organizer.id}/catalog`;
  const name = `Catalog test package ${randomUUID().slice(0, 8)}`;
  const cancelledName = `Cancelled package ${randomUUID().slice(0, 8)}`;
  const createPath = "/v1/admin/organizer-catalog/packages";

  try {
    const listed = await page.request.get(
      new URL("admin/organizer-catalog", api).href,
      { headers },
    );
    expect(listed.ok()).toBe(true);
    const { items } = (await listed.json()) as {
      items: {
        collection: string;
        id: string;
        name: string;
        pricing?: { pricingMode: string };
      }[];
    };

    const service = items.find(
      (item) =>
        item.collection === "services" &&
        item.pricing?.pricingMode === "base_excess",
    )!;

    const venue = items.find((item) => item.collection === "venues")!;

    expect(service).toBeTruthy();
    expect(venue).toBeTruthy();

    await page.goto(catalogUrl);
    const categories = page.getByRole("group", { name: "Catalog categories" });

    const addButtons = [
      "Add package",
      "Add service",
      "Add venue",
      "Add showcase",
    ].map((label) => page.getByRole("button", { name: label, exact: true }));

    const [addPackage, addService, addVenue, addShowcase] = addButtons;

    // Toolbar actions follow the active category: all four in All, and
    // only the matching create action in its own tab.
    await page
      .getByRole("button", { name: "Add listing", exact: true })
      .click();

    for (const button of addButtons) await expect(button).toBeEnabled();

    await categories.getByRole("button", { name: "Services" }).click();
    await expect(addService!).toBeVisible();
    await expect(addPackage!).toHaveCount(0);
    await expect(addVenue!).toHaveCount(0);
    await categories.getByRole("button", { name: "Showcases" }).click();

    await expect(addShowcase!).toBeVisible();

    for (const button of addButtons.slice(0, 3))
      await expect(button).toHaveCount(0);

    await categories.getByRole("button", { name: "Packages" }).click();
    await expect(addService!).toHaveCount(0);
    await expect(addVenue!).toHaveCount(0);

    const editor = page.getByRole("dialog", { name: "Package editor" });
    const save = editor.getByRole("button", { name: "Save changes" });

    const tab = (label: string) =>
      editor.getByRole("tab", { name: new RegExp(`^${label}`) });

    // Canceling creates no listing.
    await addPackage!.click();
    await editor.getByLabel("Package name").fill(cancelledName);
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(editor).toBeHidden();
    await expect(
      page.getByRole("heading", { name: cancelledName }),
    ).toHaveCount(0);

    // Required price and photo are enforced before anything is written.
    await addPackage!.click();
    await editor.getByLabel("Package name").fill(name);
    await save.click();
    await expect(editor.getByRole("alert")).toHaveText(
      "Enter a positive whole peso package price.",
    );
    await editor.getByLabel("Base price").fill("20000");
    await save.click();
    await expect(editor.getByRole("alert")).toHaveText(
      "Add at least one photo.",
    );
    await expect(editor.getByLabel("Package name")).toHaveValue(name);

    await addPhotos(editor, name);
    await editor
      .getByLabel("Description")
      .fill("Reception package with venue coordination.");
    await editor.getByLabel("Event type").selectOption("Wedding");
    await editor.getByLabel("Guests included").fill("80");
    await editor.getByLabel("Duration").fill("4");
    await editor.getByLabel("Required down payment").fill("5000");

    await tab("Inclusions").click();
    await editor
      .getByRole("group", { name: "Venues" })
      .getByRole("checkbox", { name: venue.name })
      .check();
    await editor
      .getByRole("group", { name: "Services" })
      .getByRole("checkbox", { name: service.name })
      .check();
    await editor.getByRole("button", { name: "Add item" }).click();
    await editor.getByLabel("Item", { exact: true }).fill("Banquet chairs");
    await editor.getByLabel("Quantity").fill("80");
    await editor.getByRole("button", { name: "Add note" }).click();
    await editor
      .getByLabel("Note", { exact: true })
      .fill("Setup crew arrives early.");

    await tab("Exclusions").click();
    await editor.getByRole("button", { name: "Add exclusion" }).click();
    await editor.getByLabel("Exclusion 1", { exact: true }).fill("Corkage fee");

    await tab("Add-ons").click();
    await editor.getByRole("button", { name: "Add add-on" }).click();
    await editor.getByLabel("Add-on", { exact: true }).fill("Extra guest");
    await editor.getByLabel("Price", { exact: true }).fill("350");

    const preview = editor.getByRole("complementary", { name: "Live preview" });
    await expect(preview.getByRole("heading", { name })).toBeVisible();
    await expect(preview).toContainText("₱20,000");
    await expect(preview).toContainText("Banquet chairs");

    const createdResponse = written(page, "POST", createPath);
    await save.click();
    const created = await createdResponse;
    expect(created.status(), await created.text()).toBe(201);
    expect(created.request().headers()["x-organizer-slug"]).toBe(
      organizer.slug,
    );
    const createdPackage = (await created.json()) as {
      id: string;
      slug: string;
    };
    expect(createdPackage).toMatchObject({
      name,
      maxGuests: 80,
      durationMinutes: 240,
      defaultDownPaymentMinor: 500000,
      venueId: venue.id,
      price: { amountMinor: 2000000 },
      addons: [{ label: "Extra guest", unit: "guest", priceMinor: 35000 }],
    });
    await expect(editor).toBeHidden();

    // Saved listing survives a reload and opens on the public storefront.
    await page.reload();
    await categories.getByRole("button", { name: "Packages" }).click();
    const card = cardFor(page, name);
    await expect(card).toContainText("₱20,000");
    await expect(card).toContainText("80 guests");
    await expect(card).toContainText("Published");

    const listingPath = `/o/${organizer.slug}/packages/${createdPackage.slug}`;
    await showActions(card);
    const viewListing = card.getByRole("link", { name: /View listing/ });
    await expect(viewListing).toHaveAttribute("href", listingPath);
    await viewListing.click();
    await expect(page).toHaveURL((url) => url.pathname === listingPath);

    const gallery = page.getByRole("group", { name: `${name} photos` });

    const expectPublicPackage = async (price: string, guests: string) => {
      await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
      await expectPhotosLoaded(gallery, 2);
      const detail = page.locator(".catalog-detail");

      for (const text of [
        price,
        `${guests} guests included`,
        "4 hours",
        "₱5,000 down payment",
        "Reception package with venue coordination.",
        venue.name,
        service.name,
        "Banquet chairs",
        "80 items",
        "Setup crew arrives early.",
        "Corkage fee",
        "₱350 per Pax",
      ])
        await expect(detail).toContainText(text);
    };

    await expectPublicPackage("₱20,000", "80");
    const estimate = page.getByRole("region", { name: "Optional add-ons" });
    await estimate
      .getByRole("button", { name: "Increase Extra guest" })
      .click();
    await expect(estimate).toContainText("₱20,350");

    const packagePath = `${createPath}/${createdPackage.id}`;
    const packageUrl = new URL(packagePath.replace("/v1/", ""), api);
    const foreign = await page.request.get(packageUrl.href, {
      headers: { "X-Organizer-Slug": "dapithapon-coastal-events" },
    });
    expect([403, 404]).toContain(foreign.status());

    // Edit in place: saved values load, a simulated failed save (page-scoped
    // route) keeps them for recovery, then the retry saves.
    await page.goto(catalogUrl);
    await selectListing(page, name);
    const edit = page.getByRole("button", { name: `Edit ${name}` });
    const loaded = written(page, "GET", packagePath);
    await edit.click();
    expect((await loaded).ok()).toBe(true);
    await expect(editor.getByLabel("Guests included")).toHaveValue("80");
    await expect(editor.getByLabel("Base price")).toHaveValue("20000");
    await expect(
      editor.getByRole("button", { name: /^Photo \d: / }),
    ).toHaveCount(2);
    await expect(tab("Inclusions")).toContainText("3");
    await expect(tab("Exclusions")).toContainText("1");
    await expect(tab("Add-ons")).toContainText("1");
    await editor.getByLabel("Guests included").fill("90");
    await editor.getByLabel("Base price").fill("21000");

    const failingPut = "**/admin/organizer-catalog/packages/**";
    await page.route(failingPut, async (route) => {
      if (route.request().method() !== "PUT") return route.continue();

      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: "Simulated save failure. Please retry.",
        }),
      });
    });

    const failedResponse = written(page, "PUT", packagePath);
    await save.click();
    expect((await failedResponse).status()).toBe(500);
    await expect(editor.getByRole("alert")).toHaveText(
      "Simulated save failure. Please retry.",
    );
    await expect(editor.getByLabel("Base price")).toHaveValue("21000");
    const unchanged = await page.request.get(packageUrl.href, { headers });
    expect(unchanged.ok()).toBe(true);
    expect(await unchanged.json()).toMatchObject({
      id: createdPackage.id,
      maxGuests: 80,
      price: { amountMinor: 2000000 },
    });
    await page.unroute(failingPut);

    const updatedResponse = written(page, "PUT", packagePath);
    await save.click();
    expect((await updatedResponse).status()).toBe(200);
    await expect(editor).toBeHidden();

    // Persistence after reload, with exactly one card for the listing.
    await page.reload();
    await categories.getByRole("button", { name: "Packages" }).click();
    await expect(page.getByRole("heading", { name })).toHaveCount(1);
    await expect(cardFor(page, name)).toContainText("₱21,000");

    // Canceling an edit leaves the saved values intact.
    await edit.click();
    await editor.getByLabel("Base price").fill("99999");
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(editor).toBeHidden();
    await edit.click();
    await expect(editor.getByLabel("Base price")).toHaveValue("21000");
    await expect(editor.getByLabel("Guests included")).toHaveValue("90");
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();

    await page.goto(listingPath);
    await expectPublicPackage("₱21,000", "90");
  } finally {
    await logout(page, api);
  }
});

test("organizer creates and edits an hourly service from Organizer Catalog", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { api, organizer } = await signInOrganizer(
    page,
    fixtures.organizerAdminEmails.amac,
    "styled-by-amac",
  );
  const catalogUrl = `/app/organizers/${organizer.id}/catalog`;
  const name = `Catalog test service ${randomUUID().slice(0, 8)}`;
  const createPath = "/v1/admin/organizer-catalog/services";

  try {
    await page.goto(catalogUrl);
    const categories = page.getByRole("group", { name: "Catalog categories" });
    await categories.getByRole("button", { name: "Services" }).click();
    await page
      .getByRole("button", { name: "Add service", exact: true })
      .click();

    const editor = page.getByRole("dialog", { name: "Service editor" });
    const save = editor.getByRole("button", { name: "Save changes" });
    await editor.getByLabel("Service name").fill(name);
    await editor
      .getByLabel("Description")
      .fill("On-the-day event coordination.");
    await editor.getByLabel("Pricing type").selectOption("hour");
    await editor.getByLabel("How to charge").selectOption("rate");
    await editor.getByLabel("Rate per hour").fill("1500");
    await save.click();
    await expect(editor.getByRole("alert")).toHaveText(
      "Add at least one photo.",
    );
    await addPhotos(editor, name);

    const tab = (label: string) =>
      editor.getByRole("tab", { name: new RegExp(`^${label}`) });

    await tab("Inclusions").click();
    await editor.getByRole("button", { name: "Add note" }).click();
    await editor
      .getByLabel("Note", { exact: true })
      .fill("Coordination briefing");
    await tab("Exclusions").click();
    await editor.getByRole("button", { name: "Add exclusion" }).click();
    await editor
      .getByLabel("Exclusion 1", { exact: true })
      .fill("Out-of-town travel");
    await tab("Add-ons").click();
    await editor.getByRole("button", { name: "Add add-on" }).click();
    await editor.getByLabel("Add-on", { exact: true }).fill("Printed guide");
    await editor.getByLabel("Price", { exact: true }).fill("250");
    const preview = editor.getByRole("complementary", { name: "Live preview" });
    await expect(preview).toContainText("Coordination briefing");
    await expect(preview).toContainText("Out-of-town travel");

    const createdResponse = written(page, "POST", createPath);
    await save.click();
    const created = await createdResponse;
    expect(created.status(), await created.text()).toBe(201);
    expect(created.request().headers()["x-organizer-slug"]).toBe(
      organizer.slug,
    );
    const createdService = (await created.json()) as {
      id: string;
      slug: string;
    };
    expect(createdService).toMatchObject({
      name,
      pricingMode: "rate",
      rateUnit: "hour",
      basePriceMinor: 150000,
    });
    await expect(editor).toBeHidden();
    await expect(cardFor(page, name)).toContainText("₱1,500 / hour");

    await page.reload();
    await categories.getByRole("button", { name: "Services" }).click();
    const listingPath = `/o/${organizer.slug}/services/${createdService.slug}`;
    await showActions(cardFor(page, name));
    await expect(
      cardFor(page, name).getByRole("link", { name: /View listing/ }),
    ).toHaveAttribute("href", listingPath);

    const gallery = page.getByRole("group", { name: `${name} photos` });
    const estimate = page.getByRole("region", { name: "Estimate your total" });

    const expectPublicService = async (rate: string, threeHours: string) => {
      await page.goto(listingPath);
      await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
      await expectPhotosLoaded(gallery, 2);
      await expect(page.locator(".catalog-detail-price")).toContainText(rate);
      await expect(page.locator(".catalog-detail-price")).toContainText(
        "per hour",
      );
      const increase = estimate.getByRole("button", {
        name: "Increase Hours",
      });

      // Each press adds half an hour, from 1 hour to 3.
      for (let press = 0; press < 4; press += 1) await increase.click();

      await expect(estimate).toContainText(`3 hours × ${rate}`);
      await expect(estimate.locator(".ui-price-card-total dd")).toHaveText(
        threeHours,
      );
      await estimate
        .getByRole("button", { name: `Increase ${name}: Printed guide` })
        .click();
      await expect(estimate.locator(".ui-price-card-total dd")).toHaveText(
        rate === "₱1,500" ? "₱4,750" : "₱5,500",
      );
    };

    await expectPublicService("₱1,500", "₱4,500");

    await page.goto(catalogUrl);
    await categories.getByRole("button", { name: "Services" }).click();
    const servicePath = `${createPath}/${createdService.id}`;
    const edit = page.getByRole("button", { name: `Edit ${name}` });
    const loaded = written(page, "GET", servicePath);
    await edit.click();
    expect((await loaded).ok()).toBe(true);
    await expect(editor.getByLabel("Rate per hour")).toHaveValue("1500");
    await expect(
      editor.getByRole("button", { name: /^Photo \d: / }),
    ).toHaveCount(2);
    await editor.getByLabel("Rate per hour").fill("1750");
    const updatedResponse = written(page, "PUT", servicePath);
    await save.click();
    expect((await updatedResponse).status()).toBe(200);
    await expect(editor).toBeHidden();

    await page.reload();
    await categories.getByRole("button", { name: "Services" }).click();
    await expect(page.getByRole("heading", { name })).toHaveCount(1);
    await expect(cardFor(page, name)).toContainText("₱1,750 / hour");
    await edit.click();
    await expect(editor.getByLabel("Rate per hour")).toHaveValue("1750");
    await expect(tab("Inclusions")).toContainText("1");
    await expect(tab("Exclusions")).toContainText("1");
    await tab("Add-ons").click();
    await expect(editor.getByLabel("Add-on", { exact: true })).toHaveValue(
      "Printed guide",
    );
    await expect(editor.getByLabel("Price", { exact: true })).toHaveValue(
      "250",
    );
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(editor).toBeHidden();

    await expectPublicService("₱1,750", "₱5,250");
  } finally {
    await logout(page, api);
  }
});

test("the seeded hourly service is labelled and quoted per hour", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const serviceName = "Dapithapon Acoustic Duo";
  const rateMinor = 550000;
  const { api, organizer } = await signInOrganizer(
    page,
    fixtures.organizerAdminEmails.dapithapon,
    "dapithapon-coastal-events",
  );
  const customerContext = await browser.newContext({ baseURL });
  const customer = await customerContext.newPage();

  try {
    await page.goto(`/app/organizers/${organizer.id}/catalog`);
    await selectListing(page, serviceName);
    const card = cardFor(page, serviceName);
    await expect(card).toContainText("₱5,500 / hour");
    await showActions(card);
    const href = await card
      .getByRole("link", { name: /View listing/ })
      .getAttribute("href");

    await page.goto(`/o/${organizer.slug}/services`);
    await expect(cardFor(page, serviceName)).toContainText("₱5,500 / hour");
    await page.goto(href!);
    await expect(page.locator(".catalog-detail-price")).toContainText("₱5,500");
    await expect(page.locator(".catalog-detail-price")).toContainText(
      "per hour",
    );

    const customerApi = await signIn(customer, fixtures.customerEmails[2]!);
    const listed = await page.request.get(
      new URL("admin/organizer-catalog", api).href,
      { headers: { "X-Organizer-Slug": organizer.slug } },
    );
    const { items } = (await listed.json()) as {
      items: { id: string; name: string }[];
    };

    const serviceId = items.find((item) => item.name === serviceName)!.id;

    for (const hours of [1, 3, 5]) {
      // Plain booking requests belong to the default organizer, so this goes
      // through Dapithapon's storefront inquiry.
      const booked = await customer.request.post(
        new URL(`organizers/${organizer.id}/inquiries`, customerApi).href,
        {
          data: {
            submissionKey: randomUUID(),
            eventType: `Hourly quote ${randomUUID().slice(0, 8)}`,
            contactName: "Hourly Quote",
            phoneNumber: "09171234567",
            timeZone: "Asia/Manila",
            requestedDays: [
              {
                date: "2099-08-09",
                guestCount: 30,
                services: [{ serviceId, requestedHours: hours }],
              },
            ],
          },
        },
      );
      expect(booked.status(), await booked.text()).toBe(201);
      const { inquiryId } = (await booked.json()) as { inquiryId: string };
      const inquiry = await customer.request.get(
        new URL(`booking-requests/${inquiryId}`, customerApi).href,
      );
      expect(inquiry.ok(), await inquiry.text()).toBe(true);
      const { bookingRequest } = (await inquiry.json()) as {
        bookingRequest: { id: string; eventDays: { id: string }[] };
      };
      const prepared = await page.request.get(
        new URL(
          `organizer-operations/inquiries/${bookingRequest.id}/quotations/prepare?eventDayId=${bookingRequest.eventDays[0]!.id}`,
          api,
        ).href,
        { headers: { "X-Organizer-Id": organizer.id } },
      );
      expect(prepared.ok(), await prepared.text()).toBe(true);
      const { preparation } = (await prepared.json()) as {
        preparation: {
          items: { item: { serviceId?: string }; amountMinor: number }[];
        };
      };
      expect(
        preparation.items.find(({ item }) => item.serviceId === serviceId)
          ?.amountMinor,
      ).toBe(hours * rateMinor);
    }
  } finally {
    await customerContext.close();
    await logout(page, api);
  }
});

test("package service terms persist and compare across packages", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { api, organizer } = await signInOrganizer(
    page,
    fixtures.organizerAdminEmails.amac,
    "styled-by-amac",
  );
  const catalogUrl = `/app/organizers/${organizer.id}/catalog`;
  const suffix = randomUUID().slice(0, 8);
  const serviceName = `Terms service ${suffix}`;
  const packageNames = [
    `Terms package A ${suffix}`,
    `Terms package B ${suffix}`,
  ];
  const editor = page.getByRole("dialog", { name: "Package editor" });
  const save = editor.getByRole("button", { name: "Save changes" });

  const tab = (label: string) =>
    editor.getByRole("tab", { name: new RegExp(`^${label}`) });

  try {
    await page.goto(catalogUrl);
    await page
      .getByRole("group", { name: "Catalog categories" })
      .getByRole("button", { name: "Services" })
      .click();
    await page
      .getByRole("button", { name: "Add service", exact: true })
      .click();
    const serviceEditor = page.getByRole("dialog", { name: "Service editor" });
    await serviceEditor.getByLabel("Service name").fill(serviceName);
    await serviceEditor.getByLabel("Description").fill("Photo booth coverage");
    await serviceEditor.getByLabel("Pricing type").selectOption("pax");
    await serviceEditor.getByLabel("How to charge").selectOption("base_excess");
    await serviceEditor.getByLabel("Pricing type").selectOption("both");
    await serviceEditor.getByLabel("Base price").fill("4000");
    await serviceEditor.getByRole("tab", { name: /^Add-ons/ }).click();
    await serviceEditor.getByLabel("Included pax").fill("30");
    await serviceEditor.getByLabel("Included time").fill("2");
    await serviceEditor.getByLabel("Excess rate per guest").fill("50");
    await serviceEditor.getByLabel("Excess rate per hour").fill("1500");

    for (const [included, excess] of [
      ["Included pax", "Excess rate per guest"],
      ["Included time", "Excess rate per hour"],
    ]) {
      const allowance = await serviceEditor.getByLabel(included).boundingBox();
      const rate = await serviceEditor.getByLabel(excess).boundingBox();
      expect(Math.abs(allowance!.y - rate!.y)).toBeLessThan(2);
      expect(allowance!.x).toBeLessThan(rate!.x);
    }

    await serviceEditor.getByRole("tab", { name: "Overview" }).click();
    await addPhotos(serviceEditor, serviceName);
    const serviceCreated = written(
      page,
      "POST",
      "/v1/admin/organizer-catalog/services",
    );
    await serviceEditor.getByRole("button", { name: "Save changes" }).click();
    const createdService = await serviceCreated;
    expect(createdService.status()).toBe(201);
    const serviceId = (await createdService.json()).id as string;
    await expect(serviceEditor).toBeHidden();
    const categories = page.getByRole("group", { name: "Catalog categories" });
    await categories.getByRole("button", { name: "Packages" }).click();
    const slugs: string[] = [];

    for (const [index, name] of packageNames.entries()) {
      await page
        .getByRole("button", { name: "Add package", exact: true })
        .click();
      await editor.getByLabel("Package name").fill(name);
      await editor.getByLabel("Base price").fill("20000");
      await addPhotos(editor, name);
      await tab("Inclusions").click();
      await editor
        .getByRole("group", { name: "Services" })
        .getByRole("checkbox", { name: serviceName })
        .check();
      const serviceRow = editor
        .locator(".pes-row")
        .filter({ has: page.getByRole("heading", { name: serviceName }) });
      await serviceRow
        .getByLabel("Use service’s standalone configuration")
        .uncheck();
      await expect(
        serviceRow.getByLabel("Let customers add guests"),
      ).toBeChecked();

      if (index === 0) {
        await serviceRow.getByLabel("Excess rate per guest").clear();
        await save.click();
        await expect(
          serviceRow.getByText("Enter the extra guest rate."),
        ).toBeVisible();
      }

      await serviceRow
        .getByLabel("Included pax")
        .fill(index === 0 ? "50" : "20");
      await expect(serviceRow.getByRole("alert")).toHaveCount(0);
      await serviceRow
        .getByLabel("Included time")
        .fill(index === 0 ? "3" : "2");
      await serviceRow
        .getByLabel("Excess rate per guest")
        .fill(index === 0 ? "60" : "70");
      await serviceRow
        .getByLabel("Excess rate per hour")
        .fill(index === 0 ? "1200" : "1700");
      const created = written(
        page,
        "POST",
        "/v1/admin/organizer-catalog/packages",
      );
      await save.click();
      const response = await created;
      expect(response.status(), await response.text()).toBe(201);
      slugs.push((await response.json()).slug);
      await expect(editor).toBeHidden();
    }

    for (const [index, name] of packageNames.entries()) {
      await page.reload();
      await categories.getByRole("button", { name: "Packages" }).click();
      await page.getByRole("button", { name: `Edit ${name}` }).click();
      await tab("Inclusions").click();
      const row = editor
        .locator(".pes-row")
        .filter({ has: page.getByRole("heading", { name: serviceName }) });
      await expect(row.getByLabel("Included pax")).toHaveValue(
        index === 0 ? "50" : "20",
      );
      await expect(row.getByLabel("Included time")).toHaveValue(
        index === 0 ? "3" : "2",
      );
      await expect(row.getByLabel("Excess rate per guest")).toHaveValue(
        index === 0 ? "60" : "70",
      );
      await expect(row.getByLabel("Excess rate per hour")).toHaveValue(
        index === 0 ? "1200" : "1700",
      );
      await editor.getByRole("button", { name: "Cancel", exact: true }).click();
      await page.goto(`/o/${organizer.slug}/packages/${slugs[index]}`);
      const card = page
        .locator(".ui-listing-card")
        .filter({ hasText: serviceName });
      await expect(card).toContainText(index === 0 ? "50 guests" : "20 guests");

      await expect(card.locator("del")).toHaveCount(0);
      await expect(card).toContainText(index === 0 ? "₱1,200" : "₱1,700");
      await expect(card).not.toContainText("₱4,000");

      await page.goto(catalogUrl);
    }

    await categories.getByRole("button", { name: "Services" }).click();
    await page.getByRole("button", { name: `Edit ${serviceName}` }).click();
    await serviceEditor.getByRole("tab", { name: /^Add-ons/ }).click();
    await serviceEditor.getByLabel("Included pax").fill("20");
    const servicePath = `/v1/admin/organizer-catalog/services/${serviceId}`;
    let updated = written(page, "PUT", servicePath);
    await serviceEditor.getByRole("button", { name: "Save changes" }).click();
    expect((await updated).status()).toBe(200);
    await expect(serviceEditor).toBeHidden();

    await categories.getByRole("button", { name: "Packages" }).click();
    await page.getByRole("button", { name: `Edit ${packageNames[0]}` }).click();
    await tab("Inclusions").click();
    await expect(
      editor
        .locator(".pes-row")
        .filter({ has: page.getByRole("heading", { name: serviceName }) })
        .getByLabel("Included pax"),
    ).toHaveValue("50");
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();

    await categories.getByRole("button", { name: "Services" }).click();
    await page.getByRole("button", { name: `Edit ${serviceName}` }).click();
    updated = written(page, "PUT", servicePath);
    await serviceEditor.getByRole("button", { name: "Save changes" }).click();
    expect((await updated).status()).toBe(200);
    await expect(serviceEditor).toBeHidden();

    const rateName = `Rate service ${suffix}`;
    await categories.getByRole("button", { name: "Services" }).click();
    await page
      .getByRole("button", { name: "Add service", exact: true })
      .click();
    await serviceEditor.getByLabel("Service name").fill(rateName);
    await serviceEditor.getByLabel("Description").fill("Per guest service");
    await serviceEditor.getByLabel("Pricing type").selectOption("pax");
    await serviceEditor.getByLabel("How to charge").selectOption("rate");
    await serviceEditor.getByLabel("Rate per pax").fill("300");
    await addPhotos(serviceEditor, rateName);
    const rateCreated = written(
      page,
      "POST",
      "/v1/admin/organizer-catalog/services",
    );
    await serviceEditor.getByRole("button", { name: "Save changes" }).click();
    expect((await rateCreated).status()).toBe(201);
    await expect(serviceEditor).toBeHidden();
    await categories.getByRole("button", { name: "Packages" }).click();
    const ratePackage = `Rate package ${suffix}`;
    await page
      .getByRole("button", { name: "Add package", exact: true })
      .click();
    await editor.getByLabel("Package name").fill(ratePackage);
    await editor.getByLabel("Base price").fill("20000");
    await editor.getByLabel("Guests included").fill("9999");
    await addPhotos(editor, ratePackage);
    await tab("Inclusions").click();
    const catalog = await page.request.get(
      new URL("admin/organizer-catalog", api).href,
      { headers: { "X-Organizer-Slug": organizer.slug } },
    );
    expect(catalog.ok()).toBe(true);
    const { items } = (await catalog.json()) as {
      items: { collection: string; name: string; maxGuests: number | null }[];
    };

    const venue = items.find(
      (item) =>
        item.collection === "venues" &&
        item.maxGuests != null &&
        item.maxGuests < 9999,
    );

    expect(venue).toBeTruthy();
    await expect(
      editor
        .getByRole("group", { name: "Venues" })
        .getByRole("checkbox", { name: venue!.name }),
    ).toBeDisabled();
    await expect(
      editor.getByText(/Capacity .*9999 guests included/).first(),
    ).toBeVisible();
    await editor
      .getByRole("group", { name: "Services" })
      .getByRole("checkbox", { name: rateName })
      .check();
    const rateRow = editor
      .locator(".pes-row")
      .filter({ has: page.getByRole("heading", { name: rateName }) });
    await save.click();
    await expect(rateRow.getByText("Enter the included guests.")).toBeVisible();
    await rateRow.getByLabel("Included pax").fill("50");
    const valid = written(page, "POST", "/v1/admin/organizer-catalog/packages");
    await save.click();
    expect((await valid).status()).toBe(201);
    await expect(editor).toBeHidden();
  } finally {
    await logout(page, api);
  }
});

test("organizer creates a private showcase, edits, publishes and unpublishes on mobile", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { api, organizer } = await signInOrganizer(
    page,
    fixtures.organizerAdminEmails.dapithapon,
    "dapithapon-coastal-events",
  );
  const visitor = await browser.newContext({ baseURL });
  const publicPage = await visitor.newPage();
  const title = `Sunset reception ${randomUUID().slice(0, 8)}`;
  const description = "Candlelit dinner under the palms";
  const endpoint = "/v1/admin/organizer-catalog/showcases";
  const card = cardFor(page, title);

  try {
    await page.goto(`/app/organizers/${organizer.id}/catalog`);
    await page
      .getByRole("button", { name: "Add listing", exact: true })
      .click();
    await page.getByRole("button", { name: "Add showcase" }).click();
    const editor = page.getByRole("dialog", { name: "Showcase editor" });
    const preview = editor.getByRole("complementary", { name: "Live preview" });
    const discard = editor.getByRole("button", { name: "Discard" });
    await expect(
      editor.getByRole("heading", { name: "New showcase" }),
    ).toBeVisible();
    await expect(editor.getByLabel("Title")).toBeFocused();
    await expect(discard).toBeDisabled();
    await expect(preview.getByText("No cover image yet")).toBeVisible();
    await expect(
      preview.getByRole("heading", { name: "Untitled showcase" }),
    ).toBeVisible();
    await expect(page).toHaveURL(`/app/organizers/${organizer.id}/catalog`);
    const desktopBox = await editor.boundingBox();
    expect(desktopBox!.width).toBeGreaterThan(1400);
    expect(desktopBox!.height).toBe(1000);
    expect((await preview.boundingBox())!.x).toBeGreaterThan(
      (await editor.getByLabel("Title").boundingBox())!.x,
    );
    const create = editor.getByRole("button", { name: "Save draft" });
    await create.click();
    await expect(editor.getByLabel("Title")).toBeFocused();
    await expect(editor.getByRole("alert")).toHaveCount(3);
    await editor.getByLabel("Title").fill(title);
    await editor.getByLabel("Description").fill("Sunset by the sea");
    await expect(preview.getByRole("heading", { name: title })).toBeVisible();
    await expect(preview.getByText("Sunset by the sea")).toBeVisible();
    await expect(
      editor.getByRole("status").filter({ hasText: "Unsaved changes" }),
    ).toHaveText("Unsaved changes");

    async function upload(name: string, paths: string[]) {
      const chooser = page.waitForEvent("filechooser");
      await editor.getByRole("button", { name }).click();
      await (await chooser).setFiles(paths);
    }

    const invalidCover = page.waitForEvent("filechooser");
    await editor.getByRole("button", { name: "Choose cover image" }).click();
    await (
      await invalidCover
    ).setFiles({
      name: "invalid.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("invalid image"),
    });
    await expect(editor.getByRole("alert")).toContainText("JPEG");
    const uploading = Promise.withResolvers<void>();
    const mediaEndpoint = new URL("admin/organizer-catalog/showcase-media", api)
      .href;
    await page.route(mediaEndpoint, async (route) => {
      await uploading.promise;
      await route.continue();
    });

    try {
      await upload("Choose cover image", [photoPaths[0]!]);
      await expect(editor.getByText("Uploading…")).toBeVisible();
      await expect(create).toBeDisabled();
      await expect(discard).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(editor).toBeVisible();
    } finally {
      uploading.resolve();
    }

    await expect(editor.getByAltText("Cover preview")).toBeVisible();
    await page.unroute(mediaEndpoint);
    const cover = preview.getByRole("img", { name: title });
    await expect
      .poll(() =>
        cover.evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBeGreaterThan(0);
    await upload("Add gallery photos or videos", [
      ...photoPaths,
      fileURLToPath(
        new URL("../../public/images/dessert.jpg", import.meta.url),
      ),
    ]);
    await expect(editor.getByRole("button", { name: "Move up" })).toHaveCount(
      3,
    );
    await expect(editor.getByRole("alert")).toHaveCount(0);
    const photos = preview
      .getByRole("region", { name: "Gallery" })
      .locator("img");
    await expect(photos).toHaveCount(3);
    const firstPhoto = await photos.first().getAttribute("src");
    const secondPhoto = await photos.nth(1).getAttribute("src");
    expect(firstPhoto).not.toBe(secondPhoto);

    // A temporary API error must leave the editor intact for a single retry.
    const createUrl = new URL(endpoint, api).href;
    const retry = Promise.withResolvers<void>();
    await page.route(createUrl, async (route) => {
      if (route.request().method() !== "POST") return route.continue();

      await retry.promise;
      await route.fulfill({ status: 503, json: { error: "Please retry." } });
    });
    await create.click();

    try {
      await expect(
        editor.getByRole("button", { name: /Saving/ }),
      ).toBeDisabled();
      await expect(
        editor.getByRole("button", { name: "Cancel" }),
      ).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(editor).toBeVisible();
    } finally {
      retry.resolve();
    }

    await expect(editor.getByRole("alert")).toBeVisible();
    await expect(editor.getByLabel("Title")).toHaveValue(title);
    await page.unroute(createUrl);
    const creating = written(page, "POST", endpoint);
    await create.click();
    const created = await creating;
    expect(created.status()).toBe(201);
    const draft = await created.json();
    expect(draft.publishedAt).toBeNull();
    expect(draft.media).toHaveLength(3);
    await expect(card).toContainText("Draft");
    const publicUrl = new URL(
      `showcase-records/${draft.slug}?id=${draft.id}`,
      api,
    );
    const mediaUrl = new URL(draft.coverUrl, api);
    const standalone = `/showcases/${draft.slug}?id=${draft.id}`;
    const storefront = `/o/${organizer.slug}/showcases/${draft.slug}`;

    for (const url of [publicUrl.href, mediaUrl.href, storefront, standalone])
      expect((await visitor.request.get(url)).status()).toBe(404);

    const edit = editor;
    await card.getByRole("button", { name: `Edit ${title}` }).click();
    await expect(
      edit.getByRole("heading", { name: "Edit showcase" }),
    ).toBeVisible();
    await expect(edit.getByLabel("Title")).toHaveValue(title);
    await expect(discard).toBeDisabled();
    await edit.getByLabel("Title").fill("Temporary title");
    await edit.getByRole("button", { name: "Move up" }).nth(1).click();
    await expect(photos.first()).toHaveAttribute("src", secondPhoto!);
    await edit.getByRole("button", { name: "Remove cover image" }).click();
    await expect(preview.getByText("No cover image yet")).toBeVisible();
    await discard.click();
    await expect(cover).toBeVisible();
    await expect(preview.getByRole("heading", { name: title })).toBeVisible();
    await expect(photos.first()).toHaveAttribute("src", firstPhoto!);
    await expect(discard).toBeDisabled();
    await edit.getByLabel("Description").fill(description);
    await edit.getByRole("button", { name: "Move up" }).nth(1).click();
    await expect(photos.first()).toHaveAttribute("src", secondPhoto!);
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(card).toContainText(description);
    await page.reload();
    await page.getByRole("button", { name: "Showcases", exact: true }).click();
    await expect(card).toContainText(description);
    await showActions(card);
    await expect(card.getByRole("link", { name: /View listing/ })).toHaveCount(
      0,
    );
    await card.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(card).toContainText("Published");
    const published = await visitor.request.get(publicUrl.href);
    expect(published.status()).toBe(200);
    expect((await published.json()).media[0].id).toBe(draft.media[1].id);
    expect((await visitor.request.get(mediaUrl.href)).status()).toBe(200);
    await publicPage.goto(standalone);
    await expect(
      publicPage.getByRole("heading", { name: title }),
    ).toBeVisible();
    await publicPage.goto(storefront);
    await expect(
      publicPage.getByRole("heading", { name: title }),
    ).toBeVisible();
    await expect(publicPage.getByText(description)).toBeVisible();
    await expect(
      publicPage.getByRole("button", { name: "Plan a custom event" }),
    ).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    const row = page
      .getByRole("group", { name: "Listings", exact: true })
      .getByRole("button")
      .filter({ hasText: title });
    await expect(row).toBeVisible();
    const detail = page
      .getByRole("group", { name: "Listings", exact: true })
      .getByRole("article");

    if ((await row.getAttribute("aria-expanded")) === "false")
      await row.click();

    await detail.getByRole("button", { name: `Edit ${title}` }).click();
    await expect(edit.getByLabel("Description")).toHaveValue(description);
    await edit.getByLabel("Description").fill("Discard this edit");
    await expect(preview.getByText("Discard this edit")).toBeVisible();
    await expect(edit.getByText("Published", { exact: true })).toBeVisible();
    expect((await preview.boundingBox())!.y).toBeGreaterThan(
      (await edit.getByLabel("Description").boundingBox())!.y,
    );
    await preview.scrollIntoViewIfNeeded();
    await expect(preview.getByText("Discard this edit")).toBeInViewport();
    await discard.click();
    await expect(edit.getByLabel("Description")).toHaveValue(description);
    await expect(preview.getByText(description)).toBeVisible();
    await edit.getByRole("button", { name: "Cancel" }).click({ timeout: 4000 });
    await expect(edit).toBeHidden();
    await expect(detail).toContainText(description);
    await showActions(detail);
    await expect(
      detail.getByRole("link", { name: /View listing/ }),
    ).toHaveAttribute("href", storefront);
    await detail.getByRole("button", { name: "Unpublish" }).click();
    await expect(row).toContainText("Draft");
    await page.reload();
    await page
      .getByRole("combobox", { name: "Category", exact: true })
      .selectOption("showcases");
    await expect(row).toContainText("Draft");

    for (const url of [publicUrl.href, mediaUrl.href, storefront, standalone])
      expect((await visitor.request.get(url)).status()).toBe(404);
  } finally {
    await visitor.close();
    await logout(page, api);
  }
});

test("catalog discovery links only the organizer's published listings", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(8000);
  const { api, organizer } = await signInOrganizer(
    page,
    fixtures.organizerAdminEmails.amac,
    "styled-by-amac",
  );
  const headers = { "X-Organizer-Slug": organizer.slug };

  const catalog = async (slug: string) => {
    const response = await page.request.get(
      new URL("organizers/" + slug + "/catalog", api).href,
    );
    expect(response.ok()).toBe(true);

    return (await response.json())
      .items as import("@event-management/contracts/organizer-catalog").OrganizerCatalogItem[];
  };

  const items = await catalog(organizer.slug);

  const setup = items.find(
    (item) => item.name === "Mara & Liam's Garden Wedding",
  )!;

  const path = new URL("admin/organizer-catalog/showcases/" + setup.id, api)
    .href;
  async function getRecord() {
    const r = await page.request.get(path, { headers });
    expect(r.ok()).toBe(true);

    return (await r.json()) as import("@event-management/contracts/showcase").ShowcaseRecord;
  }
  const before = await getRecord();

  const payload = {
    title: before.title,
    description: before.description,
    coverMediaId: before.coverMediaId,
    mediaIds: before.media.map((m) => m.id),
    expectedUpdatedAt: before.updatedAt,
  };

  const buyer = await browser.newContext({ baseURL });
  const customer = await buyer.newPage();
  let savedAt: string | undefined;

  try {
    const foreign = (await catalog("luntian-studio-events")).find(
      (item) => item.collection === "packages",
    )!;

    const link = { collection: foreign.collection, id: foreign.id };

    for (const listingLinks of [[link], [link, link]]) {
      const rejected = await page.request.patch(path, {
        headers,
        data: { ...payload, listingLinks },
      });
      expect(rejected.status()).toBe(400);
    }

    expect((await getRecord()).updatedAt).toBe(before.updatedAt);
    await page.goto("/app/organizers/" + organizer.id + "/catalog");

    const edit = async () => {
      await page
        .getByRole("button", { name: "Showcases", exact: true })
        .click();

      await page.getByRole("button", { name: "Edit " + setup.name }).click();
    };

    await edit();
    const editor = page.getByRole("dialog", { name: "Showcase editor" });
    // Also exercise removing existing tags when running against an already tagged fixture.
    const tagged = editor.getByRole("checkbox", { checked: true });

    while (await tagged.count()) await tagged.first().uncheck();

    const names = [
      "Hiraya Garden Wedding Reception",
      "Hiraya Collection: Reception Table Florals",
      "Hiraya Garden Pavilion",
    ];

    for (const name of names) {
      await editor
        .getByRole("searchbox", { name: "Find listings to tag" })
        .fill(name);
      await editor.getByRole("checkbox", { name: new RegExp(name) }).check();
    }

    await expect(editor.getByText("In this setup")).toBeVisible();

    const response = page.waitForResponse(
      (r) => r.request().method() === "PATCH" && r.url() === path,
    );

    await editor.getByRole("button", { name: "Save changes" }).click();
    const saved = await response;
    expect(saved.status()).toBe(200);
    savedAt = (await saved.json()).updatedAt;
    await expect(editor).toBeHidden();
    await page.reload();
    await edit();

    for (const name of names)
      await expect(
        editor.getByRole("checkbox", { name: new RegExp(name) }),
      ).toBeChecked();

    await signIn(customer, fixtures.customerEmails[2]!);
    await customer.goto("/app/catalogs");
    await customer.getByRole("button", { name: "View this setup" }).click();
    const modal = customer.getByRole("dialog", { name: "Organizer showcase" });
    await expect(modal).toContainText(setup.name);

    for (const name of names) await expect(modal).toContainText(name);

    await modal
      .getByRole("button", { name: /Hiraya Garden Wedding Reception/ })
      .click();
    await expect(
      customer.getByRole("dialog", { name: "Package preview" }),
    ).toContainText(names[0]!);
    const denied = await customer.request.patch(path, {
      headers,
      data: { ...payload, expectedUpdatedAt: savedAt, listingLinks: [] },
    });
    expect([401, 403]).toContain(denied.status());
    expect((await getRecord()).updatedAt).toBe(savedAt);
    // Use a new service so the test never archives one of the organizer's real offers.
    const services = new URL("admin/organizer-catalog/services", api).href;
    const photo = await page.request.post(
      new URL("admin/catalog-media", api).href,
      {
        headers,
        multipart: {
          file: {
            name: "wedding.jpg",
            mimeType: "image/jpeg",
            buffer: await readFile(photoPaths[0]!),
          },
        },
      },
    );
    expect(photo.status()).toBe(201);
    const media = await photo.json();
    const added = await page.request.post(services, {
      headers,
      data: {
        thumbnailMediaId: media.id,
        galleryMediaIds: [media.id],
        name: "Showcase test " + randomUUID(),
        description: "Temporary service",
        pricingMode: "fixed",
        basePriceMinor: 100000,
      },
    });
    expect(added.status(), await added.text()).toBe(201);
    const serviceId = (await added.json()).id;
    const temporary = services + "/" + serviceId;

    try {
      const listingLinks = [{ collection: "services", id: serviceId }];

      const update = () =>
        page.request.patch(path, {
          headers,
          data: { ...payload, listingLinks, expectedUpdatedAt: savedAt },
        });

      const linked = await update();
      expect(linked.ok()).toBe(true);
      savedAt = (await linked.json()).updatedAt;

      const publicLinks = async () =>
        (await catalog(organizer.slug)).find((item) => item.id === setup.id)
          ?.listingLinks;

      expect(await publicLinks()).toEqual(listingLinks);
      const archived = await page.request.post(temporary + "/archive", {
        headers,
        data: {},
      });
      expect(archived.ok()).toBe(true);
      expect(await publicLinks()).toEqual([]);
      expect((await update()).status()).toBe(400);
    } finally {
      expect((await page.request.delete(temporary, { headers })).ok()).toBe(
        true,
      );
    }
  } finally {
    if (savedAt) {
      const restored = await page.request.patch(path, {
        headers,
        data: {
          ...payload,
          listingLinks: before.listingLinks ?? [],
          expectedUpdatedAt: savedAt,
        },
      });
      expect(restored.ok()).toBe(true);
    }

    await logout(page, api);
    await logout(customer, api);
    await buyer.close();
  }
});

test("catalog discovery filters, saves, compares and carries a guest estimate into an inquiry", async ({
  page,
}) => {
  test.setTimeout(65000);
  page.setDefaultTimeout(8000);
  const api = await signIn(page, fixtures.customerEmails[3]!);

  try {
    expect(
      (await (await page.request.get(new URL("me", api).href)).json()).role,
    ).toBe("customer");
    await page.route("**/v1/organizer-directory", (route) => route.abort(), {
      times: 1,
    });
    await page.goto("/app/catalogs");
    await expect(
      page.getByText("Some catalogs couldn’t be loaded."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Try again" }).click();

    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });

    const tab = (name: string) => page.getByRole("tab", { name });

    const query = page.getByLabel("Search catalogs");
    const cards = page.locator(".discovery-card");
    await expect(cards.first()).toBeVisible();
    const title = page.locator(".discovery-story h2");
    const first = await title.innerText();
    await button("Next showcase").click();
    await expect(title).not.toHaveText(first);
    await button("Previous showcase").click();
    await expect(title).toHaveText(first);
    await page.getByLabel("Event type").selectOption("Wedding");
    await expect(page.locator(".discovery-hero")).toHaveCount(0);
    await expect(cards.first()).toContainText("Wedding");
    await button("Clear filters").click();
    await query.fill("Recognition Night and Awards");
    await expect(cards).toHaveCount(3);
    await button("Budget").click();
    await page.getByLabel("Maximum budget").fill("289,000");
    await button("Apply").click();
    await expect(cards).toHaveCount(2);
    await page.getByLabel("Sort by").selectOption("low");
    await expect(cards.first()).toContainText("₱285,000");
    await button("Compare both packages").click();
    const comparison = page.getByRole("dialog", { name: "Package comparison" });
    await expect(comparison).toContainText("₱2,500 less");
    await expect(comparison).toContainText("Not included");
    await page.keyboard.press("Escape");
    await expect(button("Compare both packages")).toBeFocused();

    for (const card of await cards.all())
      await card.getByRole("button", { name: /^Save / }).click();

    await page.reload();
    await button("Saved (2)").click();
    await button("Compare packages").click();
    await expect(comparison).toBeVisible();
    await page.keyboard.press("Escape");
    await button("Saved (2)").click();
    await page
      .getByRole("button", { name: /^Remove .* from saved/ })
      .first()
      .click();
    await expect(
      page.getByRole("button", { name: /^Remove .* from saved/ }),
    ).toHaveCount(1);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 390, height: 844 });

    for (const name of ["Services", "Venues", "Organizers", "Packages"]) {
      await tab(name).click();
      await expect(tab(name)).toHaveAttribute("aria-selected", "true");
      await expect(
        page.getByRole("tabpanel").locator("article").first(),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);

      if (name === "Services" || name === "Venues") {
        const entity = name === "Services" ? "Service" : "Venue";
        const trigger = cards.first().getByRole("button", { name: /^Open / });
        await trigger.click();
        const detail = page.getByRole("dialog", { name: entity + " preview" });
        await expect(
          detail.getByRole("button", {
            name: "Inquire about this " + entity.toLowerCase(),
          }),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
      }

      if (name === "Venues") {
        await query.fill("Tagaytay");
        await expect(cards.first()).toContainText("Tagaytay");
        await button("Guests").click();
        await page.getByLabel("Number of guests").fill("10000");
        await button("Apply").click();
        await expect(page.getByText(/No venues match/)).toBeVisible();
        await button("Clear filters").click();
      }
    }

    await query.fill("no matching events here");
    await expect(page.getByText(/No packages match/)).toBeVisible();
    await query.fill("Hiraya Garden Wedding Reception");
    await button("Guests").click();
    const guests = page.getByLabel("Number of guests");
    await guests.fill("0");
    await button("Apply").click();
    await expect(guests).toHaveAttribute("aria-invalid", "true");
    await guests.fill("60");
    await button("Apply").click();
    await expect(cards.first()).toContainText(
      "Hiraya Garden Wedding Reception",
    );
    await expect(cards.first()).toContainText("₱154,500");
    await expect(cards.first()).toContainText("10 × ₱650");
    await button("Open Hiraya Garden Wedding Reception").click();
    const preview = page.getByRole("dialog", { name: "Package preview" });
    await expect(preview).toContainText("₱154,500");
    await preview
      .getByRole("button", { name: "Inquire with this estimate" })
      .first()
      .click();
    const wizard = page.getByRole("dialog", {
      name: "Tell us about your event",
    });
    await expect(wizard).toContainText(
      "Hiraya Garden Wedding Reception, 60 guests",
    );
  } finally {
    await logout(page, api);
  }
});
