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

async function openTwoDaySchedule(page: Page, specialRequests?: string) {
  await page.goto(`/o/${slug}/packages/dapithapon-sunset-dinner-reception`);
  const bookButton = page.getByRole("button", { name: "Inquire about this package" });
  await expect(
    bookButton.locator("xpath=ancestor::astro-island"),
  ).not.toHaveAttribute("ssr", "");
  await bookButton.click();
  const wizard = page.getByRole("dialog", {
    name: "Tell us about your event",
  });
  await wizard.getByRole("radio", { name: "Wedding" }).check();
  await wizard
    .getByLabel("Contact name")
    .fill(`Booking E2E ${crypto.randomUUID()}`);
  await wizard.getByLabel("Phone number").fill("09171234567");

  if (specialRequests) {
    const note = wizard.getByLabel("Special requests (optional)");
    await expect(note).toBeHidden();
    await wizard
      .getByRole("button", { name: "Add note for special requests" })
      .click();
    await expect(note).toBeFocused();
    await note.fill(specialRequests);
    await note.press("Escape");
    await expect(note).toBeHidden();
    await expect(
      wizard.getByRole("button", { name: "Edit note for special requests" }),
    ).toBeFocused();
  }

  await wizard.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Number of event days").fill("2");
  await page.getByRole("button", { name: "Continue" }).click();
}

test("Schedule keeps optional notes separate for each day", async ({
  page,
}) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(10_000);
  const api = await signIn(page, 0);

  try {
    await openTwoDaySchedule(page);
    const schedule = page.getByRole("dialog");
    const add = schedule.getByRole("button", { name: "Add note" });
    const edit = schedule.getByRole("button", { name: "Edit note" });
    const note = schedule.getByLabel("Note (optional)", { exact: true });
    await expect(note).toBeHidden();
    await add.click();
    await expect(note).toBeFocused();
    await note.fill("Bring flowers");
    await note.press("Escape");
    await expect(edit).toBeFocused();
    await expect(note).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await schedule.getByRole("button", { name: /^Day 2/ }).click();
    await add.click();
    await expect(note).toHaveValue("");
    await schedule.getByRole("button", { name: /^Day 1/ }).click();
    await expect(edit).toHaveAttribute("aria-expanded", "false");
    await edit.click();
    await expect(note).toHaveValue("Bring flowers");
    await note.fill("");
    await add.click();
    await expect(add).toHaveAttribute("aria-expanded", "false");
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});

test("storefront package preselection survives two-day review and submission", async ({
  page,
}) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(10_000);
  const api = await signIn(page, 0);

  try {
    await openTwoDaySchedule(page, "Use the garden entrance");
    await page.getByRole("button", { name: "Add note" }).click();
    await page
      .getByLabel("Note (optional)", { exact: true })
      .fill("Bring flowers");
    await page.getByRole("button", { name: "Edit note" }).click();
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
    const serviceNote = services.getByLabel(
      `Notes for ${serviceName} (optional)`,
    );
    await expect(serviceNote).toBeHidden();
    await services
      .getByRole("button", { name: `Add note for ${serviceName}` })
      .click();
    await expect(serviceNote).toBeFocused();
    await serviceNote.fill("Play during dinner");
    await serviceNote.press("Escape");
    await expect(serviceNote).toBeHidden();
    await page.getByRole("button", { name: "Review request" }).click();
    const review = page.getByRole("dialog", {
      name: "Review your booking request",
    });
    await expect(
      review.getByText("Use the garden entrance", { exact: true }),
    ).toBeVisible();
    await expect(
      review.getByText("Bring flowers", { exact: true }),
    ).toHaveCount(1);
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
    const { requestedDays, notes } = response.request().postDataJSON();
    expect(notes).toBe("Use the garden entrance");
    expect(bookingRequest.inquiryDetails.notes).toBe(notes);
    expect(requestedDays[0].notes).toBe("Bring flowers");
    expect(requestedDays[1].notes).toBeUndefined();
    expect(requestedDays[0].services[0].notes).toBe("Play during dinner");
    expect(longDay.services[0].notes).toBeNull();
    expect(longDay.notes).toBeNull();
    expect(bookingRequest.eventDays[1].notes).toBeNull();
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
    await expect(newChat).toBeVisible();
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
