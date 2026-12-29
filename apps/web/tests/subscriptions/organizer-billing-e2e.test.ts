import { expect, test } from "@playwright/test";
import type { Profile } from "@event-management/contracts/profile";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

test("Starter shows the organizer's permit and expands recent payments on mobile", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Organizer", exact: true }).click();
  await page
    .getByLabel("Email address")
    .fill(fixtures.organizerAdminEmails.amac);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const login = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const response = await login;
  expect(response.ok()).toBe(true);
  const api = new URL("../", response.url());

  try {
    await page.waitForURL((url) => url.pathname.startsWith("/app/"));
    const me = await page.request.get(new URL("me", api).href);
    expect(me.ok()).toBe(true);
    const profile: Profile = await me.json();

    const organizer = profile.organizerMemberships.find(
      (item) => item.slug === "styled-by-amac",
    );

    expect(organizer?.role).toBe("admin");

    if (!organizer) throw new Error("Missing organizer fixture");

    const payments = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname ===
        "/v1/organizer-operations/subscription/payments",
    );

    await page.goto(`/app/organizers/${organizer.id}/billing`);
    const permit = page.getByRole("article", { name: "Starter plan" });
    await expect(
      permit.getByText(organizer.name, { exact: true }),
    ).toBeVisible();
    await expect(permit.getByText("Active", { exact: true })).toBeVisible();
    await expect(permit.getByText("Paid through")).toBeVisible();
    await expect(permit.getByRole("listitem")).toHaveText([
      "Public storefront",
      "Customer inquiries",
      "Packages and services",
      "Custom quotations",
      "Venues and showcases",
      "Event scheduling",
    ]);
    await expect(
      permit.getByRole("button", { name: "Renew Starter" }),
    ).toBeEnabled();

    const attempts = await payments;
    expect(attempts.ok()).toBe(true);
    const count = (await attempts.json()).payments.length;
    expect(count).toBeGreaterThan(3);
    const history = page.getByRole("region", { name: "Payment history" });
    const rows = history.getByRole("rowheader");
    await expect(rows).toHaveCount(Math.min(7, count));
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(rows).toHaveCount(3);
    const expand = history.getByRole("button", { name: "View all" });
    await expand.press("Enter");
    await expect(rows).toHaveCount(count);
    const collapse = history.getByRole("button", { name: "Show less" });
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    await collapse.click();
    await expect(rows).toHaveCount(3);
    await expect(expand).toHaveAttribute("aria-expanded", "false");
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});
