import { expect, test, type Page } from "@playwright/test";
import type { Profile } from "@event-management/contracts/profile";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

async function openWorkspace(page: Page, account: "amac" | "dapithapon") {
  await page.goto("/login");
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
  await page.getByRole("button", { name: "Organizer", exact: true }).click();
  await page
    .getByLabel("Email address")
    .fill(fixtures.organizerAdminEmails[account]);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const login = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const response = await login;
  expect(response.ok()).toBe(true);
  const api = new URL("../", response.url());
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));
  const me = await page.request.get(new URL("me", api).href);
  expect(me.ok()).toBe(true);
  const profile: Profile = await me.json();
  const slug =
    account === "amac" ? "styled-by-amac" : "dapithapon-coastal-events";

  const organizer = profile.organizerMemberships.find(
    (item) => item.slug === slug,
  );

  if (!organizer) throw new Error("Missing organizer fixture");

  expect(organizer.role).toBe("admin");
  await page.goto("/app/organizers/" + organizer.id);
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 1, name: "Overview" }),
  ).toBeVisible();

  return { api, organizer };
}

test("organizer navigation keeps the logo, live count and storefront together", async ({
  page,
}) => {
  test.setTimeout(60000);
  const { api, organizer } = await openWorkspace(page, "amac");
  const sidebar = page.getByRole("complementary").first();
  const nav = sidebar.getByRole("navigation");

  try {
    await expect(
      sidebar.getByRole("img", { name: organizer.name }),
    ).toBeVisible();
    await expect(sidebar).not.toContainText("SALIKHA");
    await expect(page.getByText(organizer.name, { exact: true })).toHaveCount(
      0,
    );
    await expect(nav.getByRole("link")).toHaveCount(8);
    await expect(nav.locator('[aria-current="page"]')).toHaveText("Overview");
    const requests = await page.request.get(
      new URL("organizers/" + organizer.slug + "/change-requests", api).href,
    );
    expect(requests.ok()).toBe(true);

    const pending = (await requests.json()).requests.filter(
      (item: { status: string }) => item.status === "pending",
    ).length;

    const changes = nav.getByRole("link", { name: /^Change requests/ });
    await expect(changes).toHaveAccessibleName(
      pending ? "Change requests " + pending : "Change requests",
    );
    await page.getByRole("button", { name: /^Notifications/ }).click();
    const notifications = page.getByRole("dialog", { name: "Notifications" });
    await expect(notifications).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(notifications).toBeHidden();

    for (const name of [
      "Catalog",
      "Messages",
      "Quotations",
      "Change requests",
      "Schedule",
      "Organizer Details",
      "Billing",
      "Overview",
    ]) {
      const link = nav.getByRole("link", { name: new RegExp("^" + name) });
      await link.click();
      await expect(link).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
      await expect(
        page.getByRole("button", { name: /^Notifications/ }),
      ).toBeInViewport();

      if (name === "Messages") {
        await expect(
          page.getByRole("heading", { name: "Conversations" }),
        ).toBeInViewport();
        await expect(
          page.getByText("Select a conversation", { exact: true }),
        ).toBeInViewport();
      }
    }

    const visit = sidebar.getByRole("link", { name: "Visit storefront" });
    await expect(visit.locator("svg")).toHaveCount(2);
    await visit.click();
    await expect(page).toHaveURL("/o/" + organizer.slug);
    await expect(
      page.getByRole("navigation", { name: "Storefront navigation" }),
    ).toBeVisible();
    await expect(
      page.getByRole("img", { name: organizer.name }).first(),
    ).toBeVisible();
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});

test("a short mobile drawer shows the business name and keeps sign out reachable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { api, organizer } = await openWorkspace(page, "dapithapon");
  const open = page.getByRole("button", { name: "Open navigation" });
  const close = page.getByRole("button", { name: "Close navigation" });
  const exit = page.getByRole("button", { name: "Sign out" });
  let signedOut = false;

  try {
    await expect(page.getByText(organizer.name, { exact: true })).toBeHidden();
    await open.click();
    await expect(close).toBeFocused();
    await expect(
      page.getByRole("link", { name: organizer.name, exact: true }),
    ).toBeVisible();
    await expect(page.getByText(organizer.name, { exact: true })).toHaveCount(
      1,
    );
    await expect(exit.locator("svg")).toBeVisible();
    await expect(exit).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(close).toBeHidden();
    await expect(open).toBeFocused();
    await open.click();
    await close.click();
    await expect(open).toBeFocused();
    await open.click();
    await page.route("**/v1/auth/logout", (route) => route.abort(), {
      times: 1,
    });
    await exit.click();
    await expect(page.getByRole("alert")).toHaveText(
      "Could not sign out. Please try again.",
    );
    await expect(exit).toBeEnabled();
    await page.setViewportSize({ width: 568, height: 320 });
    const billing = page.getByRole("link", { name: "Billing", exact: true });
    await billing.focus();
    await expect(billing).toBeInViewport();
    await expect(exit).toBeInViewport({ ratio: 1 });
    await exit.click();
    await expect(page).toHaveURL("/login");
    await expect(page.getByLabel("Email address")).toBeVisible();
    const me = await page.request.get(new URL("me", api).href);
    expect(me.status()).toBe(401);
    signedOut = true;
  } finally {
    if (!signedOut) await page.request.post(new URL("auth/logout", api).href);
  }
});
