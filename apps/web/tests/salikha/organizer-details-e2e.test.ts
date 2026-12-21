import { expect, test } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

test("invalid save opens closed settings and focuses the first invalid field", async ({
  page,
}) => {
  await page.goto("/login");
  await page
    .getByLabel("Email address")
    .fill(fixtures.organizerAdminEmails.amac);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const loginResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = await loginResponse;
  expect(login.ok()).toBe(true);

  const api = new URL("../", login.url());

  try {
    await page.waitForURL((url) => url.pathname.startsWith("/app/"));
    const response = await page.request.get(new URL("me", api).href);
    expect(response.ok()).toBe(true);
    const profile = await response.json();

    const organizer = profile.organizerMemberships.find(
      ({ slug }: { slug: string }) => slug === "styled-by-amac",
    );

    expect(organizer?.role).toBe("admin");

    await page.goto(`/app/organizers/${organizer.id}/details`);
    const form = page.getByRole("group", { name: "Public organizer details" });
    const coverage = form
      .locator("summary")
      .filter({ hasText: "Service coverage" });
    const office = form.locator("summary").filter({ hasText: "Office visits" });
    const serviceArea = form.getByLabel("Service area", { exact: true });
    const mapLink = form.getByLabel("Public map link");
    const introduction = form.getByLabel("Short introduction");
    const draft = "Unsaved introduction kept across validation.";

    await expect(serviceArea).toBeHidden();
    await expect(mapLink).toBeHidden();
    await introduction.fill(draft);
    await coverage.click();
    await serviceArea.fill("");
    await coverage.click();
    await office.click();
    await mapLink.fill("invalid-map-link");
    await office.click();

    await expect(serviceArea).toBeHidden();
    await expect(mapLink).toBeHidden();
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(serviceArea).toBeVisible();
    await expect(form.getByText("Enter a service area.")).toBeVisible();
    await expect(serviceArea).toBeFocused();
    await expect(mapLink).toBeVisible();
    await expect(mapLink).toHaveAttribute("aria-invalid", "true");
    await expect(introduction).toHaveValue(draft);
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});
