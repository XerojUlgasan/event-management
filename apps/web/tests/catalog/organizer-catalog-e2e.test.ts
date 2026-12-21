import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const thumbnailPath = fileURLToPath(
  new URL("../../public/images/wedding.jpg", import.meta.url),
);

type Organizer = { id: string; slug: string; role: string; isPublic: boolean };

async function signIn(page: Page) {
  await page.goto("/login");
  await page
    .getByLabel("Email address")
    .fill(fixtures.organizerAdminEmails.amac);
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
  const api = new URL("../", login.url());
  const session = await page.request.get(new URL("me", api).href);
  expect(session.ok()).toBe(true);
  const profile = (await session.json()) as {
    organizerMemberships: Organizer[];
  };

  const organizer = profile.organizerMemberships.find(
    ({ slug }) => slug === "styled-by-amac",
  );

  expect(organizer?.role).toBe("admin");

  return { api, organizer: organizer! };
}

const cardFor = (page: Page, name: string) =>
  page.locator("article").filter({ has: page.getByRole("heading", { name }) });

test("organizer creates, edits, cancels and recovers a package from Organizer Catalog", async ({
  page,
}) => {
  // The shared editor asks to confirm discarding unsaved changes.
  page.on("dialog", (dialog) => void dialog.accept());
  const { api, organizer } = await signIn(page);
  const catalogUrl = `/app/organizers/${organizer.id}/catalog`;
  const name = `Catalog test package ${randomUUID().slice(0, 8)}`;
  const cancelledName = `Cancelled package ${randomUUID().slice(0, 8)}`;

  try {
    await page.goto(catalogUrl);
    const categories = page.getByRole("group", { name: "Catalog categories" });
    const addPackage = page.getByRole("button", {
      name: "Add package",
      exact: true,
    });
    const addService = page.getByRole("button", {
      name: "Add service",
      exact: true,
    });
    const addVenue = page.getByRole("button", {
      name: "Add venue",
      exact: true,
    });

    // Toolbar actions follow the active category: all three in All, and
    // only the matching create action in its own tab.
    for (const label of ["Add package", "Add service", "Add venue"]) {
      await expect(
        page.getByRole("button", { name: label, exact: true }),
      ).toBeEnabled();
    }

    await categories.getByRole("button", { name: "Packages" }).click();
    await expect(addPackage).toBeVisible();
    await expect(addService).toHaveCount(0);
    await expect(addVenue).toHaveCount(0);
    await categories.getByRole("button", { name: "Services" }).click();
    await expect(addService).toBeVisible();
    await expect(addPackage).toHaveCount(0);
    await expect(addVenue).toHaveCount(0);
    await categories.getByRole("button", { name: "Showcases" }).click();
    await expect(addPackage).toHaveCount(0);
    await expect(addService).toHaveCount(0);
    await expect(addVenue).toHaveCount(0);
    await categories.getByRole("button", { name: "All" }).click();

    // Canceling setup creates no listing.
    await addPackage.click();
    const setup = page.getByRole("dialog", { name: "Create package" });
    await setup.getByLabel("Package name").fill(cancelledName);
    await setup.getByRole("button", { name: "Cancel" }).click();
    await expect(setup).toBeHidden();
    await expect(
      page.getByRole("heading", { name: cancelledName }),
    ).toHaveCount(0);

    // Create through the shared dialog and editor, with thumbnail and canvas.
    await addPackage.click();
    await setup.getByLabel("Package name").fill(name);
    await setup.getByLabel("Maximum guests").fill("80");
    await setup.getByLabel("Total price (PHP)").fill("20000");
    await setup
      .getByLabel("Description")
      .fill("Reception package with venue coordination.");
    await setup.getByRole("button", { name: "Continue to editor" }).click();
    await expect(setup.getByRole("alert")).toHaveText(
      "Add a card thumbnail to continue.",
    );
    await expect(setup.getByLabel("Package name")).toHaveValue(name);
    await setup
      .getByLabel("Choose card thumbnail")
      .setInputFiles(thumbnailPath);
    const preview = setup.getByRole("article");
    await expect(preview.getByRole("heading", { name })).toBeVisible();
    await expect(preview).toContainText("₱20,000");
    await expect(
      preview.getByRole("button", { name: "Change image" }),
    ).toBeVisible();
    await setup.getByRole("button", { name: "Continue to editor" }).click();

    const editor = page.getByRole("dialog", { name: "Package editor" });
    await editor.getByRole("button", { name: "Use thumbnail" }).click();
    const save = editor.getByRole("button", { name: "Save" });

    const createdResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname ===
          "/v1/admin/organizer-catalog/packages",
    );

    await save.click();
    const created = await createdResponse;
    expect(created.status()).toBe(201);
    expect(created.request().headers()["x-organizer-slug"]).toBe(
      organizer.slug,
    );
    const createdPackage = (await created.json()) as {
      id: string;
      slug: string;
      name: string;
      imageUrl: string | null;
      maxGuests: number;
      price: { amountMinor: number };
      sections: { widgets: { media?: { url?: string } | null }[] }[];
    };
    expect(createdPackage).toMatchObject({
      name,
      maxGuests: 80,
      price: { amountMinor: 20000 * 100 },
    });
    expect(createdPackage.imageUrl).toBeTruthy();
    expect(createdPackage.sections[0]?.widgets[0]?.media?.url).toBe(
      createdPackage.imageUrl,
    );
    await expect(editor).toBeHidden();
    await expect(cardFor(page, name)).toBeVisible();

    // View listing stays separate from Edit: a link only when the listing is
    // public and the storefront is public; Edit is available either way.
    await page.reload();
    await categories.getByRole("button", { name: "Packages" }).click();
    const card = cardFor(page, name);
    await expect(card).toContainText("₱20,000");
    await expect(card).toContainText("80 guests");
    const viewListing = card.getByRole("link", { name: /View listing/ });

    if (organizer.isPublic) {
      const listingPath = `/o/${organizer.slug}/packages/${createdPackage.slug}`;
      await expect(viewListing).toHaveAttribute("href", listingPath);
      await viewListing.click();
      await expect(page).toHaveURL((url) => url.pathname === listingPath);
      await expect(
        page.getByRole("heading", { name, exact: true }),
      ).toBeVisible();
      await page.goto(catalogUrl);
      await categories.getByRole("button", { name: "Packages" }).click();
    } else {
      await expect(viewListing).toHaveCount(0);
      await expect(page.getByText("Your storefront is private")).toBeVisible();
    }

    await expect(
      card.getByRole("button", { name: `Edit ${name}` }),
    ).toBeEnabled();

    const packageUrl = new URL(
      `admin/organizer-catalog/packages/${createdPackage.id}`,
      api,
    );
    const foreign = await page.request.get(packageUrl.href, {
      headers: { "X-Organizer-Slug": "dapithapon-coastal-events" },
    });
    expect([403, 404]).toContain(foreign.status());

    // Edit in place: details and thumbnail load, a simulated failed save
    // (page-scoped route) keeps values for recovery, then the retry saves.
    const edit = page.getByRole("button", { name: `Edit ${name}` });

    const loaded = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        new URL(response.url()).pathname === packageUrl.pathname,
    );

    await edit.click();
    expect((await loaded).ok()).toBe(true);
    await editor.getByRole("button", { name: "Package details" }).click();
    const details = page.getByRole("dialog", { name: "Package details" });
    await expect(details.getByLabel("Maximum guests")).toHaveValue("80");
    await expect(details.getByLabel("Total price (PHP)")).toHaveValue("20000");
    await expect(
      details.getByRole("button", { name: "Change image" }),
    ).toBeVisible();
    await details.getByLabel("Maximum guests").fill("90");
    await details.getByLabel("Total price (PHP)").fill("21000");
    await details.getByRole("button", { name: "Done" }).click();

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

    const failedResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        new URL(response.url()).pathname === packageUrl.pathname,
    );

    await save.click();
    expect((await failedResponse).status()).toBe(500);
    await expect(
      editor.getByRole("alert").and(editor.locator(".pe-error")),
    ).toHaveText("Simulated save failure. Please retry.");
    const saved = await page.request.get(packageUrl.href, {
      headers: { "X-Organizer-Slug": organizer.slug },
    });
    expect(saved.ok()).toBe(true);
    expect(await saved.json()).toMatchObject({
      id: createdPackage.id,
      maxGuests: 80,
      price: { amountMinor: 20000 * 100 },
    });
    await editor.getByRole("button", { name: "Package details" }).click();
    await expect(details.getByLabel("Total price (PHP)")).toHaveValue("21000");
    await details.getByRole("button", { name: "Done" }).click();
    await page.unroute(failingPut);

    const updatedResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        new URL(response.url()).pathname === packageUrl.pathname,
    );

    await save.click();
    expect((await updatedResponse).status()).toBe(200);
    await expect(editor).toBeHidden();

    // Persistence after reload, with exactly one card for the listing.
    await page.reload();
    await categories.getByRole("button", { name: "Packages" }).click();
    await expect(page.getByRole("heading", { name })).toHaveCount(1);
    await expect(cardFor(page, name)).toContainText("₱21,000");

    // Canceling an edit leaves the saved values intact.
    await page.getByRole("button", { name: `Edit ${name}` }).click();
    await editor.getByRole("button", { name: "Package details" }).click();
    await expect(details.getByLabel("Total price (PHP)")).toHaveValue("21000");
    await details.getByLabel("Total price (PHP)").fill("99999");
    await details.getByRole("button", { name: "Done" }).click();
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(editor).toBeHidden();

    await page.getByRole("button", { name: `Edit ${name}` }).click();
    await editor.getByRole("button", { name: "Package details" }).click();
    await expect(details.getByLabel("Total price (PHP)")).toHaveValue("21000");
    await expect(details.getByLabel("Maximum guests")).toHaveValue("90");
    await details.getByRole("button", { name: "Done" }).click();
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(editor).toBeHidden();
  } finally {
    await page.request.post(new URL("auth/logout", api).href).catch(() => {});
  }
});

test("organizer creates and edits an hourly service from Organizer Catalog", async ({
  page,
}) => {
  page.on("dialog", (dialog) => void dialog.accept());
  const { api, organizer } = await signIn(page);
  const catalogUrl = `/app/organizers/${organizer.id}/catalog`;
  const name = `Catalog test service ${randomUUID().slice(0, 8)}`;

  try {
    await page.goto(catalogUrl);
    const categories = page.getByRole("group", { name: "Catalog categories" });
    await categories.getByRole("button", { name: "Services" }).click();
    await page
      .getByRole("button", { name: "Add service", exact: true })
      .click();

    const setup = page.getByRole("dialog", { name: "Create service" });
    await setup.getByLabel("Service name").fill(name);
    await setup
      .getByLabel("Description")
      .fill("On-the-day event coordination.");
    await setup.getByLabel("Hourly rate (PHP)").fill("1500");
    await setup.getByRole("button", { name: "Continue to editor" }).click();
    await expect(setup.getByRole("alert")).toHaveText(
      "Add a card thumbnail to continue.",
    );
    await setup
      .getByLabel("Choose card thumbnail")
      .setInputFiles(thumbnailPath);
    await expect(
      setup.getByRole("article").getByRole("heading", { name }),
    ).toBeVisible();
    await setup.getByRole("button", { name: "Continue to editor" }).click();

    const editor = page.getByRole("dialog", { name: "Service editor" });
    await editor.getByRole("button", { name: "Use thumbnail" }).click();

    const createdResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname ===
          "/v1/admin/organizer-catalog/services",
    );

    await editor.getByRole("button", { name: "Save" }).click();
    const created = await createdResponse;
    expect(created.status()).toBe(201);
    expect(created.request().headers()["x-organizer-slug"]).toBe(
      organizer.slug,
    );
    const createdService = (await created.json()) as {
      id: string;
      name: string;
      hourlyRatePesos: number | null;
      imageUrl: string | null;
    };
    expect(createdService).toMatchObject({ name, hourlyRatePesos: 1500 });
    expect(createdService.imageUrl).toBeTruthy();
    await expect(editor).toBeHidden();
    await expect(cardFor(page, name)).toContainText("1,500");

    await page.reload();
    await categories.getByRole("button", { name: "Services" }).click();
    await expect(cardFor(page, name)).toBeVisible();

    const loaded = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        new URL(response.url()).pathname ===
          `/v1/admin/organizer-catalog/services/${createdService.id}`,
    );

    await page.getByRole("button", { name: `Edit ${name}` }).click();
    expect((await loaded).ok()).toBe(true);
    await editor.getByRole("button", { name: "Service details" }).click();
    const details = page.getByRole("dialog", { name: "Service details" });
    await expect(details.getByLabel("Hourly rate (PHP)")).toHaveValue("1500");
    await expect(
      details.getByRole("button", { name: "Change image" }),
    ).toBeVisible();
    await details.getByLabel("Hourly rate (PHP)").fill("1750");
    await details.getByRole("button", { name: "Done" }).click();

    const updatedResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        new URL(response.url()).pathname ===
          `/v1/admin/organizer-catalog/services/${createdService.id}`,
    );

    await editor.getByRole("button", { name: "Save" }).click();
    expect((await updatedResponse).status()).toBe(200);
    await expect(editor).toBeHidden();

    await page.reload();
    await categories.getByRole("button", { name: "Services" }).click();
    await expect(page.getByRole("heading", { name })).toHaveCount(1);
    await page.getByRole("button", { name: `Edit ${name}` }).click();
    await editor.getByRole("button", { name: "Service details" }).click();
    await expect(details.getByLabel("Hourly rate (PHP)")).toHaveValue("1750");
    await details.getByRole("button", { name: "Done" }).click();
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(editor).toBeHidden();
  } finally {
    await page.request.post(new URL("auth/logout", api).href).catch(() => {});
  }
});
