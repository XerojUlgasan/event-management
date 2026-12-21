import { expect, test, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const slug = "dapithapon-coastal-events";
const packageName = "Dapithapon Sunset Dinner Reception";

async function signIn(page: Page, customerIndex: number) {
  await page.goto("/login");
  await page
    .getByLabel("Email address")
    .fill(fixtures.customerEmails[customerIndex]!);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const response = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = await response;
  expect(login.ok()).toBe(true);
  const api = new URL("/v1/", login.url());
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));
  const me = await page.request.get(new URL("me", api).href);
  expect(me.ok()).toBe(true);
  expect((await me.json()).role).toBe("customer");

  return api;
}

async function scheduleDay(
  page: Page,
  start: "Tomorrow" | "In a week",
  overnight: boolean,
) {
  await page.getByRole("button", { name: /^Start date:/ }).click();
  await page
    .getByRole("dialog", { name: "Choose start date" })
    .getByRole("button", { name: start, exact: true })
    .click();
  await page.getByLabel("Start time", { exact: true }).fill("18:00");

  if (overnight) {
    await page.getByRole("button", { name: /^End date:/ }).click();
    const endCalendar = page.getByRole("dialog", { name: "Choose end date" });
    const focusedDate = endCalendar.locator(
      '[role="grid"] button[tabindex="0"]',
    );
    await focusedDate.press("ArrowRight");
    await focusedDate.press("ArrowRight");
    await focusedDate.press("Enter");
  }

  await page
    .getByLabel("End time", { exact: true })
    .fill(overnight ? "01:00" : "23:00");
  await page.getByRole("button", { name: "Done", exact: true }).click();
}

test("storefront package preselection survives two-day review and submission", async ({
  page,
}) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(10_000);
  const api = await signIn(page, 0);

  try {
    await page.goto(`/o/${slug}/packages/dapithapon-sunset-dinner-reception`);
    const bookButton = page.getByRole("button", { name: "Book a package" });
    await expect(
      bookButton.locator("xpath=ancestor::astro-island"),
    ).not.toHaveAttribute("ssr", "");
    await bookButton.click();
    const wizard = page.getByRole("dialog", {
      name: "Tell us about your event",
    });
    await wizard.getByRole("radio", { name: "Wedding" }).check();
    await wizard.getByLabel("Contact name").fill(`Booking E2E ${crypto.randomUUID()}`);
    await wizard.getByLabel("Phone number").fill("09171234567");
    await wizard.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Number of event days").fill("2");
    await page.getByRole("button", { name: "Continue" }).click();
    await scheduleDay(page, "Tomorrow", true);
    await scheduleDay(page, "In a week", false);
    await page.getByRole("button", { name: "Continue" }).click();
    const packages = page.getByRole("group", { name: /Package Choose one/ });
    await expect(
      packages.getByRole("radio", { name: new RegExp(packageName) }),
    ).toBeChecked();
    const venues = page.getByRole("group", { name: /Venue Choose one/ });
    const services = page.getByRole("group", {
      name: /Services Choose at least one/,
    });
    const venue = venues.getByRole("radio").first();
    const service = services.getByRole("checkbox").first();
    const venueName = "Dapithapon Beach House";
    const serviceName = "Dapithapon Acoustic Duo";
    await venues.getByText(venueName, { exact: true }).click();
    await expect(venue).toBeChecked();
    await services.getByText(serviceName, { exact: true }).click();
    await expect(service).toBeChecked();
    const shared = page.getByLabel("Apply to all event days");
    await expect(shared).toBeChecked();
    await shared.uncheck();
    await shared.check();
    await page.getByRole("button", { name: "Review request" }).click();
    const review = page.getByRole("dialog", {
      name: "Review your booking request",
    });
    await expect(review.getByText(packageName, { exact: true })).toHaveCount(2);
    await expect(review.getByText(venueName, { exact: true })).toHaveCount(2);
    await expect(review.getByText(serviceName, { exact: true })).toHaveCount(2);
    await review
      .getByRole("button", { name: "Edit selections for day 1" })
      .click();
    await page
      .getByRole("group", { name: /Services Choose at least one/ })
      .getByText(serviceName, { exact: true })
      .click();
    await page.getByRole("button", { name: "Review request" }).click();
    await expect(page.getByText("Choose at least one service.")).toBeVisible();
    await page.getByRole("button", { name: "Cancel edit" }).click();
    await expect(review.getByText(serviceName, { exact: true })).toHaveCount(2);
    await expect(review.locator(".wizard-review")).not.toContainText(
      /₱|Price on request|total hours/i,
    );

    const posted = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        /\/v1\/organizers\/[^/]+\/inquiries$/.test(new URL(r.url()).pathname),
    );

    await review
      .getByRole("button", { name: "Submit Booking Request" })
      .click();
    const response = await posted;
    expect(response.ok()).toBe(true);
    const receipt = await response.json();
    expect(receipt.inquiryId).toBeTruthy();
    const readback = await page.request.get(
      new URL(`booking-requests/${encodeURIComponent(receipt.inquiryId)}`, api)
        .href,
    );
    expect(readback.ok()).toBe(true);
    const { bookingRequest } = await readback.json();
    expect(bookingRequest.id).toBe(receipt.inquiryId);
    expect(bookingRequest.eventType).toBe("Wedding");
    expect(bookingRequest.eventDays).toHaveLength(2);
    const longDay = bookingRequest.eventDays[0];
    expect(Date.parse(longDay.endDate) - Date.parse(longDay.date)).toBe(
      2 * 86_400_000,
    );
    await expect(
      page.getByRole("dialog", { name: "Inquiry sent" }),
    ).toBeVisible();
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});

test("Messages opens the shared booking wizard", async ({ page }) => {
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await signIn(page, 1);

  try {
    await page.goto(`/app/messages?storefront=${slug}`);
    const newChat = page.getByRole("button", { name: "New chat", exact: true });
    const showConversations = page.getByRole("button", {
      name: /^(Show conversations|Keep conversations open)$/,
    });

    await expect(newChat.or(showConversations).first()).toBeVisible();

    if (await showConversations.isVisible()) await showConversations.click();

    await newChat.click();
    await page
      .getByRole("button", { name: "Chat with Dapithapon Coastal Events" })
      .click();
    await page
      .getByRole("textbox", { name: "Write a message" })
      .fill("Booking wizard test inquiry");
    await page.getByRole("button", { name: "Send message" }).click();
    await page.waitForURL(
      (url) =>
        url.pathname === "/app/messages" &&
        url.searchParams.has("conversation"),
    );
    await expect(
      page
        .getByRole("region", { name: "Conversation" })
        .getByText("Booking wizard test inquiry", { exact: true })
        .last(),
    ).toBeVisible();
    const createBooking = page.getByRole("button", {
      name: "Create booking request",
    });
    await createBooking.focus();
    await createBooking.press("Enter");
    await expect(
      page.getByRole("dialog", { name: "Tell us about your event" }),
    ).toBeVisible();
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});

test("dashboard package link opens the shared booking wizard", async ({
  page,
}) => {
  const api = await signIn(page, 2);

  try {
    await page.goto("/app/home?book=hiraya-garden-wedding-reception");
    await expect(
      page.getByRole("dialog", { name: "Tell us about your event" }),
    ).toBeVisible();
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});
