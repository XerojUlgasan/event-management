import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { adminVenueSchema } from "@event-management/contracts/organizer-catalog";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const photoPaths = ["wedding.jpg", "dinner.jpg"].map((file) =>
  fileURLToPath(new URL(`../../public/images/${file}`, import.meta.url)),
);

test("organizer creates, publishes and updates a venue with photos", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await page.goto("/login");
  await page
    .getByLabel("Email address")
    .fill(fixtures.organizerAdminEmails.amac);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const signIn = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = await signIn;
  expect(login.ok()).toBe(true);
  const api = new URL("../", login.url());

  try {
    await page.waitForURL((url) => url.pathname.startsWith("/app/"));
    const session = await page.request.get(new URL("me", api).href);
    expect(session.ok()).toBe(true);
    const profile = (await session.json()) as {
      organizerMemberships: {
        id: string;
        slug: string;
        role: string;
        isPublic: boolean;
      }[];
    };

    const organizer = profile.organizerMemberships.find(
      ({ slug }) => slug === "styled-by-amac",
    );

    expect(organizer?.role).toBe("admin");
    expect(organizer?.isPublic).toBe(true);
    const catalogUrl = `/app/organizers/${organizer!.id}/catalog`;
    const name = `Catalog test venue ${randomUUID().slice(0, 8)}`;

    await page.goto(catalogUrl);
    const categories = page.getByRole("group", { name: "Catalog categories" });

    const category = (label: string) =>
      categories.getByRole("button", { name: label, exact: true });

    const addVenue = page.getByRole("button", {
      name: "Add venue",
      exact: true,
    });

    await page
      .getByRole("button", { name: "Add listing", exact: true })
      .click();
    await expect(addVenue).toBeEnabled();

    for (const label of ["Packages", "Services", "Showcases"]) {
      await category(label).click();
      await expect(category(label)).toHaveAttribute("aria-pressed", "true");
      await expect(addVenue).toHaveCount(0);
    }

    await category("Venues").click();
    await addVenue.click();

    const editor = page.getByRole("dialog", { name: "Venue editor" });
    const save = editor.getByRole("button", { name: "Save changes" });

    const field = (label: string) => editor.getByLabel(label, { exact: true });

    await field("Venue name").fill(name);
    await expect(field("Guest capacity")).toHaveValue("");
    await field("Guest capacity").fill("120");
    await field("Address").fill("Davao City");
    const pin = { latitude: 7.0707, longitude: 125.6087 };
    // Keep the browser flow independent of third-party tiles and credentials.
    await page.route("https://tiles.openfreemap.org/styles/liberty", (route) =>
      route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
    );
    await page.route("**/v1/admin/venues/lookup", (route) =>
      route.fulfill({ json: { pin } }),
    );
    await editor.getByRole("button", { name: "Find on map" }).click();
    await expect(editor.getByText("Estimated pin")).toBeVisible();
    await editor.getByRole("button", { name: "Confirm location" }).click();
    await expect(editor.getByText("Location confirmed")).toBeVisible();
    await field("Description").fill("An indoor reception space.");
    await editor
      .getByRole("button", { name: "Published", exact: true })
      .click();
    await field("Venue rate").fill("12500");
    await field("Included time").fill("4");
    await field("Overtime per hour").fill("500");
    await field("Setup before event").fill("60");
    await field("Cleanup after event").fill("30");
    await editor.getByRole("button", { name: "Add rule" }).click();
    await field("Title").fill("Curfew");
    await field("Rule").fill("Music stops at 10 PM.");

    await save.click();
    await expect(editor.getByRole("alert")).toHaveText(
      "Add at least one photo.",
    );
    await editor.getByLabel("Choose photos").setInputFiles(photoPaths);
    const photos = editor.getByRole("button", { name: /^Photo \d: / });
    await expect(photos).toHaveCount(2);

    const createResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/v1/admin/venues",
    );

    await save.click();
    const created = await createResponse;
    expect(created.status(), await created.text()).toBe(201);
    const venue = adminVenueSchema.parse(await created.json());
    expect(venue).toMatchObject({
      locationPin: pin,
      name,
      location: "Davao City",
      fixedPricePesos: 12500,
      maxGuests: 120,
      includedMinutes: 240,
      overtimeRateMinor: 50000,
      setupMinutes: 60,
      cleanupMinutes: 30,
      houseRules: [{ title: "Curfew", rule: "Music stops at 10 PM." }],
    });
    expect(venue.publishedAt).toBeTruthy();
    expect(venue.gallery).toHaveLength(2);
    await expect(editor).toBeHidden();

    await page.reload();
    await category("Venues").click();
    const card = page
      .locator("article")
      .filter({ has: page.getByRole("heading", { name }) });
    await expect(card).toContainText("₱12,500");
    await expect(card).toContainText("Up to 120 guests");
    const listingPath = `/o/${organizer!.slug}/venues/${venue.slug}`;
    const more = card.getByRole("button", { name: `More actions for ${name}` });
    await more.click();
    await expect(
      card.getByRole("link", { name: /View listing/ }),
    ).toHaveAttribute("href", listingPath);

    const expectPublicVenue = async (
      rate: string,
      guests: string,
      oneExtraHour: string,
    ) => {
      await page.goto(listingPath);
      await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
      const gallery = page.getByRole("group", { name: `${name} photos` });
      await expect(
        gallery.getByRole("button", { name: /^Show photo / }),
      ).toHaveCount(2);

      for (const image of await gallery.locator("img").all()) {
        await image.scrollIntoViewIfNeeded();
        await expect
          .poll(() =>
            image.evaluate((node) => (node as HTMLImageElement).naturalWidth),
          )
          .toBeGreaterThan(0);
      }

      await expect(page.locator(".catalog-detail-price")).toContainText(rate);
      await expect(page.locator(".catalog-detail-price")).toContainText(
        "for 4 hours",
      );
      const detail = page.locator(".catalog-detail");
      await expect(
        detail
          .getByLabel("Map of venue location")
          .locator(".maplibregl-marker"),
      ).toBeVisible();

      for (const text of [
        `Up to ${guests} guests`,
        "Davao City",
        "An indoor reception space.",
        "60 minutes",
        "30 minutes",
        "₱500 per hour",
        "Curfew",
        "Music stops at 10 PM.",
      ])
        await expect(detail).toContainText(text);

      const estimate = page.getByRole("region", {
        name: "Estimate your total",
      });
      await estimate
        .getByRole("button", { name: "Increase Extra hours" })
        .click();
      await expect(estimate.locator(".ui-price-card-total dd")).toHaveText(
        oneExtraHour,
      );
    };

    await expectPublicVenue("₱12,500", "120", "₱13,000");

    // Use a point to the right of the pin so wheel zoom visibly moves the pin.
    const map = page.getByRole("group", { name: "Map of venue location" });
    await map.scrollIntoViewIfNeeded();
    const marker = map.locator(".maplibregl-marker");
    await expect(marker).toBeVisible();
    const recenter = page.getByRole("button", { name: "Recenter map" });
    await expect(recenter).toHaveCount(0);

    const markerX = () =>
      marker.evaluate((node) => node.getBoundingClientRect().x);

    const startX = await markerX();
    const mapBox = (await map.boundingBox())!;

    const wheelPageY = await page.evaluate(() => window.scrollY);

    await page.mouse.move(
      mapBox.x + mapBox.width * 0.75,
      mapBox.y + mapBox.height / 2,
    );
    await page.mouse.wheel(0, -240);
    await expect.poll(markerX).toBeLessThan(startX - 8);
    expect(await page.evaluate(() => window.scrollY)).toBe(wheelPageY);

    const zoomedX = await markerX();
    await page.mouse.wheel(0, 240);
    await expect.poll(markerX).toBeGreaterThan(zoomedX + 8);
    await page.mouse.move(3, 120);
    await page.mouse.wheel(0, -160);
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeLessThan(wheelPageY);

    await map.scrollIntoViewIfNeeded();
    const panBox = (await map.boundingBox())!;
    await page.mouse.move(
      panBox.x + panBox.width * 0.6,
      panBox.y + panBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      panBox.x + panBox.width * 0.8,
      panBox.y + panBox.height / 2,
      { steps: 12 },
    );
    await page.mouse.up();
    await expect(recenter).toBeVisible();
    await recenter.press("Enter");
    await expect
      .poll(async () => Math.abs((await markerX()) - startX))
      .toBeLessThan(2);
    await expect(recenter).toHaveCount(0);
    await expect(map.locator(".maplibregl-canvas")).toBeFocused();

    await page.goto(catalogUrl);
    await category("Venues").click();
    const edit = page.getByRole("button", { name: `Edit ${name}` });
    await edit.click();
    await expect(field("Venue rate")).toHaveValue("12500");
    await expect(editor.getByText("Location confirmed")).toBeVisible();
    await expect(photos).toHaveCount(2);

    // A published venue cannot lose every photo; Discard restores them.
    for (let left = 2; left > 0; left--) {
      await photos.first().click();
      await editor.getByRole("button", { name: "Remove", exact: true }).click();
      await expect(photos).toHaveCount(left - 1);
    }

    await save.click();
    await expect(editor.getByRole("alert")).toHaveText(
      "Add a photo before publishing this venue.",
    );
    await editor.getByRole("button", { name: "Discard" }).click();
    await expect(photos).toHaveCount(2);

    const venuePath = `admin/venues/${venue.id}`;

    const update = async () => {
      const updated = page.waitForResponse(
        (response) =>
          response.request().method() === "PUT" &&
          new URL(response.url()).pathname === `/v1/${venuePath}`,
      );

      await save.click();
      expect((await updated).status()).toBe(200);
      await expect(editor).toBeHidden();
      await page.reload();
      await category("Venues").click();
    };

    // A draft keeps its edits and leaves the storefront.
    await field("Guest capacity").fill("140");
    await field("Venue rate").fill("15000");
    await editor.getByRole("button", { name: "Draft", exact: true }).click();
    await update();
    await expect(card).toContainText("Draft");
    await more.click();
    await expect(card.getByRole("button", { name: "Archive" })).toBeVisible();
    await expect(card.getByRole("link", { name: /View listing/ })).toHaveCount(
      0,
    );
    expect((await page.goto(listingPath))?.status()).toBe(404);

    await page.goto(catalogUrl);
    await category("Venues").click();
    await edit.click();
    await expect(field("Guest capacity")).toHaveValue("140");
    await expect(field("Venue rate")).toHaveValue("15000");
    await editor
      .getByRole("button", { name: "Published", exact: true })
      .click();
    await update();

    const readback = await page.request.get(new URL(venuePath, api).href, {
      headers: { "X-Organizer-Slug": organizer!.slug },
    });
    expect(readback.ok()).toBe(true);
    const saved = adminVenueSchema.parse(await readback.json());
    expect(saved.locationPin).toEqual(pin);
    expect(saved).toMatchObject({
      fixedPricePesos: 15000,
      maxGuests: 140,
      imageUrl: venue.imageUrl,
    });
    expect(saved.gallery).toEqual(venue.gallery);

    // The same venue also opens for editing from All, not only from Venues.
    await category("All").click();
    await page
      .getByRole("group", { name: "Listings", exact: true })
      .getByRole("button")
      .filter({ hasText: name })
      .click();
    await edit.click();
    await expect(field("Guest capacity")).toHaveValue("140");
    await expect(field("Venue rate")).toHaveValue("15000");
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(editor).toBeHidden();

    await expectPublicVenue("₱15,000", "140", "₱15,500");
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});
