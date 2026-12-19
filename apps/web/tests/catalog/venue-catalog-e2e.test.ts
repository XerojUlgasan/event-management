import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { adminVenueSchema } from "@event-management/contracts/organizer-catalog";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

test("organizer creates and updates a venue with its own card thumbnail", async ({
  page,
}) => {
  // The shared editor asks to confirm discarding unsaved changes.
  page.on("dialog", (dialog) => void dialog.accept());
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
      organizerMemberships: { id: string; slug: string; role: string }[];
    };

    const organizer = profile.organizerMemberships.find(
      ({ slug }) => slug === "styled-by-amac",
    );

    expect(organizer?.role).toBe("admin");
    const catalogUrl = `/app/organizers/${organizer!.id}/catalog`;
    const name = `Catalog test venue ${randomUUID().slice(0, 8)}`;

    await page.goto(catalogUrl);
    const categories = page.getByRole("group", { name: "Catalog categories" });
    const addVenue = page.getByRole("button", {
      name: "Add venue",
      exact: true,
    });

    await expect(addVenue).toBeEnabled();

    for (const category of ["Packages", "Services", "Showcases"]) {
      const tab = categories.getByRole("button", {
        name: category,
        exact: true,
      });

      await tab.click();
      await expect(tab).toHaveAttribute("aria-pressed", "true");
      await expect(addVenue).toHaveCount(0);
    }

    await categories
      .getByRole("button", { name: "Venues", exact: true })
      .click();
    await addVenue.click();
    const setup = page.getByRole("dialog", { name: "Create venue" });
    const continueToEditor = setup.getByRole("button", {
      name: "Continue to editor",
    });
    await setup.getByLabel("Venue name").fill(name);
    await setup.getByLabel("Description").fill("An indoor reception space.");
    await setup.getByLabel("Location").fill("Davao City");
    await setup.getByLabel("Capacity").fill("120");
    await setup.getByLabel("Fixed price (PHP)").fill("12500");
    await continueToEditor.click();
    await expect(setup.getByRole("alert")).toHaveText(
      "Add a card thumbnail to continue.",
    );
    await setup
      .getByLabel("Choose card thumbnail")
      .setInputFiles(
        fileURLToPath(
          new URL("../../public/images/wedding.jpg", import.meta.url),
        ),
      );
    const card = setup.getByRole("article");
    await expect(card.getByRole("heading", { name })).toBeVisible();
    await expect(card).toContainText("₱12,500");
    await expect(
      card.getByRole("button", { name: "Change image" }),
    ).toBeVisible();
    await expect(card.locator("img")).toHaveJSProperty("complete", true);

    await setup.getByRole("button", { name: "Published", exact: true }).click();
    await continueToEditor.click();
    const editor = page.getByRole("dialog", { name: "Venue editor" });
    const save = editor.getByRole("button", { name: "Save venue" });
    await save.click();
    await expect(editor.locator("fieldset").getByRole("alert")).toHaveText(
      "Add a photo before publishing this venue.",
    );
    await editor.getByRole("button", { name: "Use thumbnail" }).click();

    const createResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/v1/admin/venues",
    );

    await save.click();
    const created = await createResponse;
    expect(created.status()).toBe(201);
    const venue = adminVenueSchema.parse(await created.json());
    expect(venue).toMatchObject({
      name,
      fixedPricePesos: 12500,
      maxGuests: 120,
    });
    expect(venue.imageUrl).toBeTruthy();
    expect(venue.sections[0]?.widgets[0]?.media?.url).toBe(venue.imageUrl);

    const edit = page.getByRole("button", { name: `Edit ${name}` });
    await edit.click();
    await editor.getByRole("button", { name: "Venue details" }).click();
    const details = page.getByRole("dialog", { name: "Venue details" });
    await expect(details.getByLabel("Fixed price (PHP)")).toHaveValue("12500");
    await expect(
      details.getByRole("button", { name: "Change image" }),
    ).toBeVisible();
    await details.getByLabel("Capacity").fill("140");
    await details.getByLabel("Fixed price (PHP)").fill("15000");
    await details.getByRole("button", { name: "Done" }).click();

    const venuePath = `admin/venues/${venue.id}`;

    const updated = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        new URL(response.url()).pathname === `/v1/${venuePath}`,
    );

    await save.click();
    expect((await updated).status()).toBe(200);
    await expect(editor).toBeHidden();
    await page.reload();
    await edit.click();
    await editor.getByRole("button", { name: "Venue details" }).click();
    await expect(details.getByLabel("Capacity")).toHaveValue("140");
    await expect(details.getByLabel("Fixed price (PHP)")).toHaveValue("15000");

    const readback = await page.request.get(new URL(venuePath, api).href, {
      headers: { "X-Organizer-Slug": organizer!.slug },
    });
    expect(readback.ok()).toBe(true);
    expect(adminVenueSchema.parse(await readback.json())).toMatchObject({
      fixedPricePesos: 15000,
      maxGuests: 140,
      imageUrl: venue.imageUrl,
      sections: venue.sections,
    });
    await details.getByRole("button", { name: "Done" }).click();
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(editor).toBeHidden();

    // The same venue also opens for editing from All, not only from Venues.
    await categories.getByRole("button", { name: "All" }).click();
    await edit.click();
    await editor.getByRole("button", { name: "Venue details" }).click();
    await expect(details.getByLabel("Capacity")).toHaveValue("140");
    await expect(details.getByLabel("Fixed price (PHP)")).toHaveValue("15000");
    await details.getByRole("button", { name: "Done" }).click();
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(editor).toBeHidden();
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});
