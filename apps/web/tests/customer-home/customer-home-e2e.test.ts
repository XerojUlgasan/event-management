import { expect, test, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

async function signIn(page: Page, customer = 0) {
  const email = fixtures.customerEmails[customer];
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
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
  const profile = await me.json();
  expect(profile.role).toBe("customer");
  expect(profile.email === email).toBe(true);
  await page
    .getByRole("navigation", { name: "Customer workspace" })
    .getByRole("button", { name: "Home", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    profile.displayName.split(" ")[0],
  );

  return api;
}

async function latestBooking(page: Page, api: URL) {
  const requests = await page.request.get(
    new URL("booking-requests/mine", api).href,
  );
  expect(requests.ok()).toBe(true);

  return (await requests.json()).bookingRequests[0];
}

test("an accepted request opens the right request and keeps notifications unread", async ({
  page,
}) => {
  const api = await signIn(page);
  const item = await latestBooking(page, api);

  const unread = async () => {
    const response = await page.request.get(new URL("notifications", api).href);
    expect(response.ok()).toBe(true);

    return (await response.json()).unreadCount;
  };

  const before = await unread();
  await expect(
    page.getByText("Date not yet confirmed", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: item.eventType }),
  ).toContainText(item.organizerName);
  await page.getByRole("button", { name: "View all", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "All updates" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "View all", exact: true }),
  ).toBeFocused();
  await page.getByRole("button", { name: "View all", exact: true }).click();
  await page.getByRole("button", { name: "All notifications" }).click();
  await expect(
    page.getByRole("heading", { name: "Notifications", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("heading", { name: "Notifications", exact: true }),
  ).toHaveCount(0);
  expect(await unread()).toBe(before);
  await page.getByRole("button", { name: "View request", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText(item.organizerName);
  expect(new URL(page.url()).searchParams.get("bookingRequest")).toBe(item.id);
});

test("a scheduled event opens its confirmed details", async ({ page }) => {
  const api = await signIn(page, 1);
  const item = await latestBooking(page, api);
  const card = page.getByRole("region", { name: "Your wedding" });
  await expect(card).toContainText("Booking confirmed");
  await card.getByRole("button", { name: "View event" }).click();
  await expect(page.getByRole("dialog")).toContainText(item.organizerName);
  expect(new URL(page.url()).searchParams.get("bookingRequest")).toBe(item.id);
});

test("reply on mobile reaches the matching organizer and request", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await signIn(page, 4);
  const item = await latestBooking(page, api);
  await expect(page.getByText("Reply needed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reply to organizer" }).click();
  await expect(page.getByLabel("Write a message")).toBeVisible();
  const id = new URL(page.url()).searchParams.get("conversation");
  const thread = await page.request.get(
    new URL("messages/conversations/" + id, api).href,
  );
  expect(thread.ok()).toBe(true);
  const { conversation } = await thread.json();
  expect(conversation.bookingRequestId).toBe(item.id);
  expect(conversation.organizerId).toBe(item.organizerId);
});

test("retry recovers, catalog links retain storefront, and narrow screens fit", async ({
  page,
}) => {
  await signIn(page);
  await page.route(
    "**/v1/booking-requests/mine",
    (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }),
    { times: 1 },
  );
  await page.goto("/app/home?storefront=styled-by-amac");
  await expect(page.getByText("We couldn’t load your event.")).toBeVisible();
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  const plan = page.getByRole("button", { name: "Plan another event" });
  await expect(plan).toBeVisible();

  for (const width of [1440, 1024, 768, 696, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(plan).toBeVisible();

    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );

    expect(fits, "content should fit at " + width).toBe(true);
  }

  for (const name of ["Packages", "Services", "Venues", "Organizers"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("tab", { name, selected: true })).toBeVisible();
    expect(new URL(page.url()).searchParams.get("storefront")).toBe(
      "styled-by-amac",
    );
    await page.goBack();
    await expect(plan).toBeVisible();
  }

  await plan.click();
  await expect(
    page.getByRole("heading", { name: "Catalogs", exact: true }),
  ).toBeVisible();
});
