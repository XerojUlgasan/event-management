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
    const hours = form
      .locator("summary")
      .filter({ hasText: "Inquiry hours & backup contact" });
    const office = form
      .locator("summary")
      .filter({ hasText: "Travel & office visits" });
    const backup = form.getByLabel("Backup contact email", { exact: true });
    const serviceArea = form.getByLabel("Service area", { exact: true });
    const mapLink = form.getByLabel("Public map link");
    const introduction = form.getByLabel("Short introduction");
    const draft = "Unsaved introduction kept across validation.";

    await expect(serviceArea).toBeVisible();
    await expect(mapLink).toBeHidden();
    await introduction.fill(draft);
    const originalArea = await serviceArea.inputValue();
    await serviceArea.fill("");
    await hours.click();
    await form
      .getByLabel("Backup contact", { exact: true })
      .selectOption("email");
    await backup.fill("bad-email");
    await hours.click();
    await office.click();
    await mapLink.fill("invalid-map-link");
    await office.click();

    await expect(backup).toBeHidden();
    await expect(mapLink).toBeHidden();
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(serviceArea).toBeVisible();
    await expect(form.getByText("Enter a service area.")).toBeVisible();
    await expect(serviceArea).toBeFocused();
    await expect(mapLink).toBeVisible();
    await expect(mapLink).toHaveAttribute("aria-invalid", "true");
    await expect(backup).toHaveAttribute("aria-invalid", "true");
    await expect(introduction).toHaveValue(draft);

    await serviceArea.fill(originalArea);
    await hours.click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(backup).toBeFocused();
    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(introduction).not.toHaveValue(draft);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(introduction).toHaveValue(draft);
    await page.getByRole("button", { name: "Discard changes" }).click();

    await form.getByRole("button", { name: "Add link" }).click();
    await form.getByLabel("Platform", { exact: true }).selectOption("");
    await form.getByLabel("Link label").fill("Studio website");
    const website = form.getByLabel("Website URL");
    await website.fill("invalid");
    await form.getByRole("button", { name: "Done" }).click();
    await expect(website).toBeFocused();
    await expect(website).toHaveAttribute("aria-invalid", "true");
    await website.fill("https://studio.example.test/about");
    await form.getByRole("button", { name: "Done" }).click();
    const row = form.getByRole("button", { name: "Edit Studio website" });
    await expect(row).toContainText("studio.example.test/about");
    await row.click();
    await expect(website).toBeFocused();
    await form.getByRole("button", { name: "Remove" }).click();
    await expect(row).toBeHidden();
    await form.getByRole("button", { name: "Undo" }).click();
    await expect(row).toBeFocused();

    await page.setViewportSize({ width: 390, height: 844 });
    const preview = page.getByRole("complementary", {
      name: "Storefront preview",
    });
    await expect(preview).toBeHidden();
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(preview.getByText("Studio website")).toBeVisible();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(row).toBeVisible();
    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(row).toBeHidden();
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});
