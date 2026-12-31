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

const written = (page: Page, method: "POST" | "PUT" | "GET", path: string) =>
  page.waitForResponse(
    (response: Response) =>
      response.request().method() === method &&
      new URL(response.url()).pathname === path,
  );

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

test("followed service confirmation preserves and updates the package pin", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { api, organizer } = await signInOrganizer(
    page,
    fixtures.organizerAdminEmails.luntian,
    "luntian-studio-events",
  );
  const suffix = randomUUID().slice(0, 8);
  const serviceName = `Pinned service ${suffix}`;
  const packageName = `Pinned package ${suffix}`;
  const editor = page.getByRole("dialog", { name: "Service editor" });
  const packageEditor = page.getByRole("dialog", { name: "Package editor" });
  const serviceLimits = editor.getByText(
    /(minimum|maximum) (pax|guests|time|hours)/i,
  );

  try {
    await page.goto(`/app/organizers/${organizer.id}/catalog`);
    const categories = page.getByRole("group", { name: "Catalog categories" });
    await categories.getByRole("button", { name: "Services" }).click();
    await page
      .getByRole("button", { name: "Add service", exact: true })
      .click();
    await editor.getByLabel("Service name").fill(serviceName);
    await editor.getByLabel("Description").fill("Pinned pricing test");
    await editor.getByLabel("Pricing type").selectOption("pax");
    await editor.getByLabel("How to charge").selectOption("base_excess");
    await editor.getByLabel("Base price").fill("4000");
    await editor.getByRole("tab", { name: /^Add-ons/ }).click();
    await editor.getByLabel("Included pax").fill("30");
    await editor.getByLabel("Excess rate per guest").fill("100");
    await expect(serviceLimits).toHaveCount(0);
    await editor.getByRole("button", { name: "Add add-on" }).click();
    await expect(editor.getByLabel("Charged per")).toBeDisabled();
    await editor.getByLabel("Add-on", { exact: true }).fill("Print set");
    await editor.getByLabel("Price", { exact: true }).fill("1250");
    await editor.getByRole("tab", { name: /^Overview/ }).click();
    await addPhotos(editor, serviceName);
    const serviceCreated = written(
      page,
      "POST",
      "/v1/admin/organizer-catalog/services",
    );
    await editor.getByRole("button", { name: "Save changes" }).click();
    expect((await serviceCreated).status()).toBe(201);
    await expect(editor).toBeHidden();
    await categories.getByRole("button", { name: "Packages" }).click();
    await page
      .getByRole("button", { name: "Add package", exact: true })
      .click();
    await packageEditor.getByLabel("Package name").fill(packageName);
    await packageEditor.getByLabel("Base price").fill("20000");
    await addPhotos(packageEditor, packageName);
    await packageEditor.getByRole("tab", { name: /^Inclusions/ }).click();
    await packageEditor
      .getByRole("group", { name: "Services" })
      .getByRole("checkbox", { name: serviceName })
      .check();
    const row = packageEditor
      .locator(".pes-row")
      .filter({ has: page.getByRole("heading", { name: serviceName }) });
    await expect(
      row.getByLabel("Use service’s standalone configuration"),
    ).toBeChecked();
    const addons = row.getByRole("region", { name: "Service add-ons" });
    await expect(addons).toContainText("Print set");
    await expect(addons).toContainText("₱1,250 per item");
    await expect(addons.getByRole("button")).toHaveCount(0);
    await expect(addons.getByRole("textbox")).toHaveCount(0);
    await expect(addons.getByRole("spinbutton")).toHaveCount(0);
    const created = written(
      page,
      "POST",
      "/v1/admin/organizer-catalog/packages",
    );
    await packageEditor.getByRole("button", { name: "Save changes" }).click();
    expect((await created).status()).toBe(201);
    await expect(packageEditor).toBeHidden();
    await categories.getByRole("button", { name: "Services" }).click();
    await page.getByRole("button", { name: `Edit ${serviceName}` }).click();
    await editor.getByRole("tab", { name: /^Add-ons/ }).click();
    await editor.getByLabel("Excess rate per guest").fill("120");
    await editor.getByLabel("Add-on", { exact: true }).fill("Deluxe prints");
    await editor.getByLabel("Price", { exact: true }).fill("1750");
    await editor.getByRole("button", { name: "Save changes" }).click();
    const confirm = page.getByRole("dialog", {
      name: "Packages use this service",
    });
    await expect(confirm).toContainText(packageName);
    await expect
      .poll(() => confirm.evaluate((el) => el.contains(document.activeElement)))
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(confirm).toBeHidden();
    await expect(editor.getByLabel("Excess rate per guest")).toHaveValue("120");
    await editor.getByRole("button", { name: "Save changes" }).click();
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toBeHidden();
    await expect(editor.getByLabel("Excess rate per guest")).toHaveValue("120");
    await editor.getByRole("button", { name: "Save changes" }).click();
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Save service" }).click();
    await expect(editor).toBeHidden();
    await categories.getByRole("button", { name: "Packages" }).click();
    await page.getByRole("button", { name: `Edit ${packageName}` }).click();
    await packageEditor.getByLabel("Base price").fill("21000");
    await packageEditor.getByRole("button", { name: "Save changes" }).click();
    await expect(packageEditor).toBeHidden();
    await page.getByRole("button", { name: `Edit ${packageName}` }).click();
    await packageEditor.getByRole("tab", { name: /^Inclusions/ }).click();
    await expect(row).toContainText("100");
    await expect(row).toContainText("120");
    await expect(addons).toContainText("Print set");
    await expect(addons).toContainText("₱1,250 per item");
    await expect(addons).not.toContainText("Deluxe prints");
    await row.getByRole("button", { name: "Update to v2" }).click();
    await expect(addons).toContainText("Deluxe prints");
    await expect(addons).toContainText("₱1,750 per item");
    await packageEditor.getByRole("button", { name: "Save changes" }).click();
    await expect(packageEditor).toBeHidden();
    await categories.getByRole("button", { name: "Services" }).click();
    await page.getByRole("button", { name: `Edit ${serviceName}` }).click();
    await editor.getByLabel("How to charge").selectOption("rate");
    await editor.getByLabel("Rate per pax").fill("130");
    // The old form showed its minimum only for "Rate only".
    await expect(serviceLimits).toHaveCount(0);
    await editor.getByRole("button", { name: "Save changes" }).click();
    await expect(confirm).toContainText(packageName);
    await confirm.getByRole("button", { name: "Save service" }).click();
    await expect(editor).toBeHidden();
    await categories.getByRole("button", { name: "Packages" }).click();
    await page.getByRole("button", { name: `Edit ${packageName}` }).click();
    await packageEditor.getByRole("tab", { name: /^Inclusions/ }).click();
    await expect(addons).toContainText("Deluxe prints");
    await expect(addons).toContainText("₱1,750 per item");
    await row.getByRole("button", { name: "Update to v3" }).click();
    await expect(
      row.getByLabel("Use service’s standalone configuration"),
    ).toBeDisabled();
    await expect(
      row.getByLabel("Use service’s standalone configuration"),
    ).not.toBeChecked();
    await expect(row.getByLabel("How to charge")).toBeDisabled();
    await expect(row.getByLabel("Excess rate per guest")).toHaveValue("130");
    await packageEditor.getByRole("button", { name: "Save changes" }).click();
    await expect(row.getByText("Enter the included guests.")).toBeVisible();
    await packageEditor
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await page.getByRole("button", { name: `Edit ${packageName}` }).click();
    await packageEditor.getByRole("tab", { name: /^Inclusions/ }).click();
    await row.getByLabel("Use service’s standalone configuration").uncheck();
    await row.getByRole("button", { name: "Optional service" }).click();
    await packageEditor.getByRole("button", { name: "Save changes" }).click();
    await expect(row.getByText(/positive price/)).toBeVisible();
    await row.getByLabel("Price to add").fill("3000");
    await row.getByLabel("Let customers add guests").uncheck();
    await expect(row.getByLabel("Excess rate per guest")).toHaveCount(0);
    await packageEditor.getByRole("button", { name: "Save changes" }).click();
    await expect(packageEditor).toBeHidden();
    await page.getByRole("button", { name: `Edit ${packageName}` }).click();
    await packageEditor.getByRole("tab", { name: /^Inclusions/ }).click();
    await expect(row.getByLabel("Price to add")).toHaveValue("3000");
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(row).toBeVisible();
    await expect(row).toContainText(packageName);
    expect(
      await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await page.setViewportSize(size);
    await expect(row.getByLabel("Let customers add guests")).not.toBeChecked();
    await expect(row.getByLabel("Excess rate per guest")).toHaveCount(0);
    await packageEditor
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await categories.getByRole("button", { name: "Services" }).click();
    await page.getByRole("button", { name: `Edit ${serviceName}` }).click();
    await editor.getByLabel("Rate per pax").fill("140");
    await editor.getByRole("button", { name: "Save changes" }).click();
    await expect(editor).toBeHidden();
    await expect(confirm).toBeHidden();
    await categories.getByRole("button", { name: "Packages" }).click();
    const second = await page.context().newPage();

    try {
      await second.goto(`/app/organizers/${organizer.id}/catalog`);
      await second
        .getByRole("group", { name: "Catalog categories" })
        .getByRole("button", { name: "Packages" })
        .click();
      await page.getByRole("button", { name: `Edit ${packageName}` }).click();
      await second.getByRole("button", { name: `Edit ${packageName}` }).click();
      const otherEditor = second.getByRole("dialog", {
        name: "Package editor",
      });
      await packageEditor.getByLabel("Base price").fill("22000");
      await otherEditor.getByLabel("Base price").fill("23000");
      await packageEditor.getByRole("button", { name: "Save changes" }).click();
      await expect(packageEditor).toBeHidden();
      await otherEditor.getByRole("button", { name: "Save changes" }).click();
      await expect(otherEditor.getByRole("alert")).toContainText(
        "Package changed. Refresh and try again",
      );
    } finally {
      await second.close();
    }
  } finally {
    await logout(page, api);
  }
});
