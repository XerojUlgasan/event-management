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

    const addButtons = ["Add package", "Add service", "Add venue"].map(
      (label) => page.getByRole("button", { name: label, exact: true }),
    );

    const [addPackage, addService, addVenue] = addButtons;

    // Toolbar actions follow the active category: all three in All, and
    // only the matching create action in its own tab.
    for (const button of addButtons) await expect(button).toBeEnabled();

    await categories.getByRole("button", { name: "Services" }).click();
    await expect(addService!).toBeVisible();
    await expect(addPackage!).toHaveCount(0);
    await expect(addVenue!).toHaveCount(0);
    await categories.getByRole("button", { name: "Showcases" }).click();

    for (const button of addButtons) await expect(button).toHaveCount(0);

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
      .getByRole("radiogroup", { name: "Venues" })
      .getByRole("radio", { name: venue.name })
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
        "₱350 per guest",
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
    const card = cardFor(page, serviceName);
    await expect(card).toContainText("₱5,500 / hour");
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
    await serviceEditor.getByLabel("Included pax").fill("30");
    await serviceEditor.getByLabel("Excess rate per guest").fill("50");
    await serviceEditor.getByLabel("Maximum pax").fill("100");
    await serviceEditor.getByLabel("Included time").fill("2");
    await serviceEditor.getByLabel("Excess rate per hour").fill("1500");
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
      await expect(
        serviceRow.getByLabel("Let customers add guests"),
      ).toBeChecked();

      if (index === 0) {
        await serviceRow.getByLabel("Included guests").fill("101");
        const rejected = written(
          page,
          "POST",
          "/v1/admin/organizer-catalog/packages",
        );
        await save.click();
        expect((await rejected).status()).toBe(400);
        await expect(serviceRow.getByRole("alert")).toBeVisible();
      }

      await serviceRow
        .getByLabel("Included guests")
        .fill(index === 0 ? "50" : "20");
      await expect(serviceRow.getByRole("alert")).toHaveCount(0);
      await serviceRow
        .getByLabel("Included hours")
        .fill(index === 0 ? "3" : "2");
      await serviceRow
        .getByLabel("Extra guest rate")
        .fill(index === 0 ? "60" : "70");
      await serviceRow
        .getByLabel("Extra hour rate")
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
      await expect(row.getByLabel("Included guests")).toHaveValue(
        index === 0 ? "50" : "20",
      );
      await expect(row.getByLabel("Included hours")).toHaveValue(
        index === 0 ? "3" : "2",
      );
      await expect(row.getByLabel("Extra guest rate")).toHaveValue(
        index === 0 ? "60" : "70",
      );
      await expect(row.getByLabel("Extra hour rate")).toHaveValue(
        index === 0 ? "1200" : "1700",
      );
      await editor.getByRole("button", { name: "Cancel", exact: true }).click();
      await page.goto(`/o/${organizer.slug}/packages/${slugs[index]}`);
      const card = page
        .locator(".ui-listing-card")
        .filter({ hasText: serviceName });
      await expect(card).toContainText(index === 0 ? "50 guests" : "20 guests");

      if (index === 0) {
        await expect(card.locator("del")).toContainText([
          "₱4,000",
          "30 guests",
          "2 hours",
          "₱1,500",
        ]);
      } else {
        await expect(card.locator("del")).toHaveCount(0);
      }

      await page.goto(catalogUrl);
    }

    await categories.getByRole("button", { name: "Services" }).click();
    await page.getByRole("button", { name: `Edit ${serviceName}` }).click();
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
        .getByLabel("Included guests"),
    ).toHaveValue("50");
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();

    await categories.getByRole("button", { name: "Services" }).click();
    await page.getByRole("button", { name: `Edit ${serviceName}` }).click();
    await serviceEditor.getByLabel("Maximum pax").fill("40");
    updated = written(page, "PUT", servicePath);
    await serviceEditor.getByRole("button", { name: "Save changes" }).click();
    expect((await updated).status()).toBe(400);
    await expect(serviceEditor.getByRole("alert")).toContainText(
      packageNames[0],
    );
    await serviceEditor.getByLabel("Maximum pax").fill("100");
    await serviceEditor.getByLabel("Pricing type").selectOption("fixed");
    updated = written(page, "PUT", servicePath);
    await serviceEditor.getByRole("button", { name: "Save changes" }).click();
    expect((await updated).status()).toBe(400);
    await expect(serviceEditor.getByRole("alert")).toContainText(
      packageNames[0],
    );
    await serviceEditor
      .getByRole("button", { name: "Cancel", exact: true })
      .click();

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
    await editor
      .getByRole("radiogroup", { name: "Venues" })
      .getByRole("radio", { name: venue!.name })
      .check();
    await expect(
      editor.getByText(/Package guests exceed the venue maximum/),
    ).toBeVisible();
    await editor
      .getByRole("group", { name: "Services" })
      .getByRole("checkbox", { name: rateName })
      .check();
    const rateRow = editor
      .locator(".pes-row")
      .filter({ has: page.getByRole("heading", { name: rateName }) });
    const invalid = written(
      page,
      "POST",
      "/v1/admin/organizer-catalog/packages",
    );
    await save.click();
    expect((await invalid).status()).toBe(400);
    await expect(rateRow.getByRole("alert")).toBeVisible();
    await rateRow.getByLabel("Included guests").fill("50");
    const valid = written(page, "POST", "/v1/admin/organizer-catalog/packages");
    await save.click();
    expect((await valid).status()).toBe(201);
    await expect(editor).toBeHidden();
  } finally {
    await logout(page, api);
  }
});
