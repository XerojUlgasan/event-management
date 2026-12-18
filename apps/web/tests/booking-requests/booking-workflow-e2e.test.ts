import { expect, test, type Locator, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const storefront = "/o/styled-by-amac";
const packageSlug = "hiraya-garden-wedding-reception";
const packageName = "Hiraya Garden Wedding Reception";
const familyPackage = "Hiraya Family Merienda Reception";
const venueSlug = "hiraya-garden-pavilion";
const venue = "Hiraya Garden Pavilion";
const serviceSlug = "hiraya-floral-portrait-backdrop";
const backdrop = "Hiraya Floral Portrait Backdrop";
const florals = "Hiraya Reception Table Florals";

function dialog(page: Page) {
  return page.getByRole("dialog").last();
}

async function ready(button: Locator) {
  const island = button.locator("xpath=ancestor::astro-island[1]");
  await expect(island).not.toHaveAttribute("ssr", "");

  return button;
}

async function openStorefront(page: Page) {
  await page.goto(storefront);
  await (
    await ready(
      page.getByRole("button", { name: "Plan a custom event", exact: true }),
    )
  ).click();
}

async function catalogChoice(page: Page, category: string, item: string) {
  await dialog(page)
    .getByRole("button", { name: new RegExp(`^${category}`) })
    .click();
  const search = dialog(page).getByRole("searchbox");
  await search.fill(item);
  await dialog(page).getByRole("button", { name: item, exact: true }).click();
}

async function calendarDate(section: Locator, ordinal: number) {
  const date = section.locator(".ui-month-calendar-day:enabled").nth(ordinal);
  const label = await date.getAttribute("aria-label");
  expect(label).toBeTruthy();
  await date.click();

  return label!;
}

async function signIn(
  page: Page,
  surface: Page | Locator = page,
  email = fixtures.customerEmails.at(-1)!,
) {
  await surface.getByLabel("Email address").fill(email);
  await surface.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const login = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/auth/login",
  );

  await surface.getByRole("button", { name: "Sign in", exact: true }).click();
  const response = await login;
  expect(response.ok()).toBe(true);
  await response.finished();
  await expect
    .poll(async () => {
      return page
        .evaluate(async () => {
          const session = await fetch("/v1/me", { cache: "no-store" });

          return session.ok ? (await session.json()).role : null;
        })
        .catch(() => null);
    })
    .toBe("customer");
}

async function enterDetails(page: Page, eventType: string) {
  const form = dialog(page);
  await form.getByLabel("Event type").fill(eventType);
  await form.getByLabel("Contact name").fill("Booking QA Customer");
  await form.getByLabel("Phone number").fill("09171234567");
}

test("customizes nonconsecutive days, applies with conflict protection, and edits review", async ({
  context,
  page,
}) => {
  test.slow();
  await openStorefront(page);
  const flow = dialog(page);
  await expect(
    flow
      .getByRole("navigation", { name: "Booking progress" })
      .getByRole("button"),
  ).toHaveText(["1Choose", "2Details", "3Extras", "4Review"]);
  await catalogChoice(page, "Packages", packageName);
  await flow.getByRole("button", { name: "Multi-day event" }).click();
  await flow.getByRole("button", { name: "Next month" }).click();
  const first = await calendarDate(flow, 2);
  await expect(
    flow.getByRole("button", { name: "Done editing dates" }),
  ).toHaveCount(0);
  const second = await calendarDate(flow, 5);
  await expect(flow.locator(".ui-month-calendar")).toHaveCount(0);
  await enterDetails(page, "Multi day rehearsal");
  const guests = flow.getByLabel("Guests (optional)");
  await guests.fill("0");
  await flow
    .getByRole("button", { name: "Apply these details to all days" })
    .click();
  await expect(guests).toHaveAttribute("aria-invalid", "true");
  await flow.getByRole("button", { name: "Next day", exact: true }).click();
  await expect(flow.getByRole("button", { name: /^Day 1,/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await flow.getByRole("button", { name: "Go to extras" }).click();
  await expect(guests).toHaveAttribute("aria-invalid", "true");
  await guests.fill("40");
  await expect(guests).not.toHaveAttribute("aria-invalid", "true");
  await guests.press("End");
  await guests.pressSequentially("e+-");
  await expect(guests).toHaveValue("40");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("40.5"));
  await guests.evaluate((input) => {
    input.addEventListener("paste", (event) => {
      if (event instanceof ClipboardEvent)
        input.dataset.pasted = event.clipboardData?.getData("text");
    });
  });
  await guests.selectText();
  await guests.press("Control+v");
  await expect(guests).toHaveAttribute("data-pasted", "40.5");
  await expect(guests).toHaveValue("40");
  await flow.getByRole("button", { name: "Next day", exact: true }).click();
  await expect(flow.getByText(second, { exact: true })).toBeVisible();
  await flow.getByLabel("Guests (optional)").fill("25");
  await flow.getByRole("button", { name: "Change package" }).click();
  await expect(flow.getByText(second, { exact: true })).toBeVisible();
  await flow.getByRole("button", { name: familyPackage, exact: true }).click();
  await dialog(page).getByRole("button", { name: "Replace selection" }).click();
  await flow
    .getByRole("button", { name: "Apply these details to all days" })
    .click();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await flow.getByRole("button", { name: /^Day 1,/ }).click();
  await expect(flow.getByText(first, { exact: true })).toBeVisible();
  await expect(flow.getByLabel("Guests (optional)")).toHaveValue("40");
  await flow.getByRole("button", { name: "Go to extras" }).click();

  await flow.getByRole("button", { name: /^Services/ }).click();
  await flow.getByRole("button", { name: backdrop, exact: true }).click();
  await flow.getByRole("button", { name: florals, exact: true }).click();
  await expect(flow.getByText("2 selected", { exact: true })).toBeVisible();
  await flow.getByRole("button", { name: "Done" }).click();
  await flow.getByText("Service hours and notes", { exact: true }).click();
  const hours = flow.getByLabel(`Requested hours for ${backdrop} (optional)`);
  await hours.fill("4");
  await hours.fill("2.5");
  await expect(hours).toHaveValue("4");
  await hours.fill("0");
  await flow.getByRole("button", { name: "Next day", exact: true }).click();
  await expect(hours).toHaveAttribute("aria-invalid", "true");
  await expect(flow.getByRole("button", { name: /^Day 1,/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await hours.clear();
  await expect(hours).toHaveValue("");
  await expect(hours).not.toHaveAttribute("aria-invalid", "true");
  await flow
    .getByRole("button", { name: "Apply these extras to all days" })
    .click();
  await expect(
    flow.getByRole("status").filter({ hasText: "Applied extras" }),
  ).toBeVisible();
  await flow.getByRole("button", { name: "Undo" }).click();
  await flow.getByRole("button", { name: "Next day", exact: true }).click();
  await catalogChoice(page, "Venues", venue);
  await flow.getByRole("button", { name: "Review booking" }).click();
  await expect(
    flow.getByRole("heading", { name: "Review your request" }),
  ).toBeVisible();
  await expect(flow.getByText("Priced items subtotal")).toBeVisible();

  const secondDay = flow
    .locator("details.booking-flow-disclosure")
    .filter({ hasText: familyPackage });
  await secondDay.locator("summary").click();
  await secondDay.getByRole("button", { name: "Edit day details" }).click();
  await expect(flow.getByText(second, { exact: true })).toBeVisible();
  await flow.getByLabel("Guests (optional)").fill("28");
  await flow.getByRole("button", { name: "Save changes" }).click();
  await expect(
    flow.getByRole("heading", { name: "Review your request" }),
  ).toBeVisible();

  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });

    const overflow = await flow.evaluate(
      (el) => el.scrollWidth > el.clientWidth,
    );

    expect(overflow).toBe(false);
    await expect(
      flow.getByRole("button", { name: "Sign in to continue" }),
    ).toBeVisible();
  }

  await flow.getByRole("button", { name: "Edit dates" }).click();
  await flow
    .getByRole("button", { name: /^Change / })
    .nth(1)
    .click();
  await flow.getByRole("button", { name: first, exact: true }).click();
  await expect(
    flow.getByText("That date is already selected. Choose a different date."),
  ).toBeVisible();
  const moved = await calendarDate(flow, 7);
  await expect(flow.getByText(moved, { exact: true })).toBeVisible();
  await expect(flow.getByLabel("Guests (optional)")).toHaveValue("28");
  await flow.getByRole("button", { name: "Edit dates" }).click();
  await calendarDate(flow, 10);
  await expect(flow.getByText(packageName, { exact: true })).toBeVisible();
  await flow.getByRole("button", { name: "Edit dates" }).click();
  await flow
    .getByRole("button", { name: /^Remove / })
    .nth(2)
    .click();
  await dialog(page).getByRole("button", { name: "Remove day" }).click();
  await expect(
    flow.getByRole("list", { name: "Selected dates" }).getByRole("listitem"),
  ).toHaveCount(2);
  await flow.getByRole("button", { name: "One-day event" }).click();
  await dialog(page)
    .getByRole("button", { name: `Keep ${moved}`, exact: true })
    .click();
  await expect(
    flow.getByRole("group", { name: "Select event day" }),
  ).toHaveCount(0);
  await expect(flow.getByLabel("Guests (optional)")).toHaveValue("28");
});

test("restricts booking input while typing and pasting and preserves optional details", async ({
  context,
  page,
}) => {
  await openStorefront(page);
  const flow = dialog(page);
  await flow
    .getByRole("button", { name: "Plan a custom event", exact: true })
    .click();
  await calendarDate(flow, 0);

  const eventType = flow.getByLabel("Event type");
  const name = flow.getByLabel("Contact name");
  const phone = flow.getByLabel("Phone number");
  const guests = flow.getByLabel("Guests (optional)");
  const continueButton = flow.getByRole("button", {
    name: "Continue to extras",
  });
  await eventType.fill("   ");
  await name.fill("1234");
  await phone.fill("123ABC4567");
  await expect(name).toHaveValue("");
  await expect(phone).toHaveValue("");
  await continueButton.click();

  for (const field of [eventType, name, phone]) {
    await expect(field).toHaveAttribute("aria-invalid", "true");
  }

  await expect(eventType).toBeFocused();

  await eventType.fill("");
  await eventType.pressSequentially("Family2 reunion!");
  await expect(eventType).toHaveValue("Family reunion");
  await name.fill("Zoë Reyes");
  await name.press("End");
  await name.pressSequentially("123-");
  await expect(name).toHaveValue("Zoë Reyes");
  await guests.pressSequentially("99999");
  await expect(guests).toHaveValue("9999");
  await phone.pressSequentially("a812");
  await expect(phone).toHaveValue("");

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  const paste = async (field: Locator, value: string) => {
    await page.evaluate((text) => navigator.clipboard.writeText(text), value);
    await field.selectText();
    await field.press("Control+v");
  };

  await paste(eventType, "Wedding 2026");
  await expect(eventType).toHaveValue("Family reunion");
  await paste(name, "Zoë123");
  await expect(name).toHaveValue("Zoë Reyes");
  await paste(guests, "10000");
  await expect(guests).toHaveValue("9999");
  await paste(phone, "+1 (202) 555-0142");
  await expect(phone).toHaveValue("");
  await paste(phone, "+63 (917) 123-4567");
  await expect(phone).toHaveValue("9171234567");
  await phone.press("End");
  await phone.pressSequentially("8f");
  await expect(phone).toHaveValue("9171234567");

  for (const field of [eventType, name, phone]) {
    await expect(field).not.toHaveAttribute("aria-invalid", "true");
  }

  await flow.getByText("Time and notes", { exact: true }).click();
  await flow.getByLabel("Start time (optional)").fill("14:30");
  await flow.getByLabel("Day notes (optional)").fill("Accessible entrance");
  await flow.getByText("Budget and special requests", { exact: true }).click();
  await flow.getByLabel("Budget (optional)").fill("₱30,000–₱45,000, flexible");
  await flow
    .getByLabel("Event details (optional)")
    .fill("Indoor venue preferred");
  await continueButton.click();
  await flow.getByRole("button", { name: "Review booking" }).click();
  await flow.locator(".booking-flow-contact summary").click();
  await expect(
    flow.getByText("+63 917 123 4567", { exact: true }),
  ).toBeVisible();
  await expect(
    flow.getByText("Budget: ₱30,000–₱45,000, flexible"),
  ).toBeVisible();
  await expect(flow.getByText("Indoor venue preferred")).toBeVisible();
  await flow
    .locator("details.booking-flow-disclosure")
    .first()
    .locator("summary")
    .click();
  await expect(flow.getByText("Accessible entrance")).toBeVisible();
  await expect(flow.getByText(/14:30/)).toBeVisible();
});

test("existing listing links preselect packages, venues and services", async ({
  page,
}) => {
  const cases = [
    [`${storefront}/packages/${packageSlug}`, "Book a package", packageName],
    [`${storefront}/venues/${venueSlug}`, "Book a venue", venue],
    [`${storefront}/services/${serviceSlug}`, "Book a service", backdrop],
    [`/packages/${packageSlug}`, "Book a package", packageName],
    [`/services/${serviceSlug}`, "Book a service", backdrop],
  ];

  for (const [path, action, selection] of cases) {
    await page.goto(path);
    const trigger = page.getByRole("button", { name: action, exact: true });
    await ready(trigger);
    await trigger.focus();
    await page.keyboard.press("Enter");
    const flow = dialog(page);
    await expect(
      flow.getByRole("heading", { name: "When is your event?" }),
    ).toBeVisible();
    await calendarDate(flow, 0);
    await expect(
      flow.getByText(selection, { exact: true }).filter({ visible: true }),
    ).toBeVisible();

    if (action === "Book a venue") {
      await enterDetails(page, "Venue only event");
      await flow.getByRole("button", { name: "Continue to extras" }).click();
      await expect(flow.getByRole("button", { name: /^Venues/ })).toHaveCount(
        0,
      );
      await expect(
        flow.getByRole("button", { name: /^Packages/ }),
      ).toBeVisible();
      await expect(
        flow.getByRole("button", { name: /^Services/ }),
      ).toBeVisible();
      await flow.getByRole("button", { name: "Review booking" }).click();
      await expect(
        flow.getByText("Estimated total", { exact: true }),
      ).toBeVisible();
    }

    await flow.getByRole("button", { name: "Choose", exact: true }).click();
    await expect(
      flow.getByRole("heading", { name: "What would you like to book?" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page.evaluate(() => sessionStorage.clear());
  }
});

test("restores a service-first draft, signs in, submits, and safely replays", async ({
  page,
}) => {
  await openStorefront(page);
  await catalogChoice(page, "Services", backdrop);
  const flow = dialog(page);
  await flow.getByRole("searchbox").fill(florals);
  await flow.getByRole("button", { name: florals, exact: true }).click();
  await flow.getByRole("button", { name: "Continue with 2 selected" }).click();
  await calendarDate(flow, 0);
  await enterDetails(page, "Booking workflow browser test");
  await flow.getByRole("button", { name: "Continue to extras" }).click();
  await expect(flow.getByRole("button", { name: /^Services/ })).toHaveCount(0);
  await flow.getByRole("button", { name: "Review booking" }).click();
  await page.goto(`${storefront}?inquiry=resume`);
  await expect(
    flow.getByRole("heading", { name: "Review your request" }),
  ).toBeVisible();
  await flow.getByRole("button", { name: "Sign in to continue" }).click();
  await signIn(page, dialog(page));

  const responsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/v1\/organizers\/[^/]+\/inquiries$/.test(
        new URL(response.url()).pathname,
      ),
  );

  const submit = flow.getByRole("button", {
    name: "Submit booking request",
    exact: true,
  });
  await submit.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  const response = await responsePromise;
  expect(response.ok()).toBe(true);
  const receipt = await response.json();
  const payload = response.request().postDataJSON();
  expect(payload.requestedDays).toHaveLength(1);
  expect(payload.requestedDays[0].services).toHaveLength(2);
  await expect(
    dialog(page).getByRole("heading", { name: "Booking request sent" }),
  ).toBeVisible();

  const replay = await page.request.post(new URL(response.url()).pathname, {
    data: payload,
  });
  expect(replay.ok()).toBe(true);
  expect(await replay.json()).toEqual(receipt);
  const saved = await page.request.get(
    `/v1/booking-requests/${receipt.inquiryId}`,
  );
  expect(saved.ok()).toBe(true);
  expect((await saved.json()).bookingRequest.eventDays).toHaveLength(1);
  await page.request.post("/v1/auth/logout");
});

test("manual booking and Messages submit through their existing endpoints", async ({
  page,
}) => {
  test.slow();
  await page.goto("/login");
  await signIn(page);
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));
  await page.goto(`/app/home?book=${packageSlug}`);
  const flow = dialog(page);
  await expect(
    flow.getByRole("heading", { name: "When is your event?" }),
  ).toBeVisible();
  await flow.getByRole("button", { name: "Multi-day event" }).click();
  await flow.getByRole("button", { name: "Next month" }).click();
  await calendarDate(flow, 0);
  await calendarDate(flow, 3);
  await expect(flow.getByText(packageName, { exact: true })).toBeVisible();
  await enterDetails(page, "Manual booking browser test");
  await flow.getByLabel("Guests (optional)").fill("20");
  await flow.getByRole("button", { name: "Go to extras" }).click();
  await flow.getByRole("button", { name: "Next day" }).click();
  await catalogChoice(page, "Venues", venue);
  await flow.getByRole("button", { name: "Review booking" }).click();

  const manual = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/booking-requests",
  );

  await flow.getByRole("button", { name: "Submit booking request" }).click();
  const manualResponse = await manual;
  expect(manualResponse.ok()).toBe(true);
  const { bookingRequest } = await manualResponse.json();
  const manualDays = manualResponse.request().postDataJSON().requestedDays;
  expect(manualDays).toHaveLength(2);
  expect(manualDays[0].venueId).toBeNull();
  expect(manualDays[1].venueId).toBeTruthy();
  const readBack = await page.request.get(
    `/v1/booking-requests/${bookingRequest.id}`,
  );
  expect(readBack.ok()).toBe(true);
  expect((await readBack.json()).bookingRequest.eventDays).toHaveLength(2);
  await expect(
    dialog(page).getByRole("heading", { name: "Booking request sent" }),
  ).toBeVisible();

  const newThread = await page.request.post("/v1/messages/conversations", {
    data: { organizerSlug: "dapithapon-coastal-events" },
  });
  expect(newThread.ok()).toBe(true);
  const { conversation } = await newThread.json();
  await page.goto(`/app/messages?conversation=${conversation.id}`);
  await page
    .getByRole("button", { name: "Create booking request", exact: true })
    .click();
  await expect(
    flow.getByRole("heading", { name: "What would you like to book?" }),
  ).toBeVisible();
  await flow
    .getByRole("button", { name: "Plan a custom event", exact: true })
    .click();
  await calendarDate(flow, 0);
  await enterDetails(page, "Messages booking browser test");
  await flow.getByRole("button", { name: "Continue to extras" }).click();
  await flow.getByRole("button", { name: "Review booking" }).click();

  const inquiry = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/v1\/organizers\/[^/]+\/inquiries$/.test(
        new URL(response.url()).pathname,
      ),
  );

  await flow.getByRole("button", { name: "Submit booking request" }).click();
  const result = await inquiry;
  expect(result.ok()).toBe(true);
  expect((await result.json()).conversationId).toBe(conversation.id);
  await expect(page).toHaveURL(new RegExp(`conversation=${conversation.id}`));
  await page.request.post("/v1/auth/logout");
});

test("a saved manual request is visible only to its original account", async ({
  page,
}) => {
  test.slow();
  await page.goto("/login");
  await signIn(page);
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));
  const linkedPackage = `/app/home?book=${packageSlug}`;
  await page.goto(linkedPackage);
  await calendarDate(dialog(page), 0);
  await enterDetails(page, "Private manual draft");
  await dialog(page).getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: /^Account menu for/ }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByLabel("Email address")).toBeVisible();
  await signIn(page, page, fixtures.customerEmails[0]!);
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));
  await page.goto(linkedPackage);
  await expect(
    dialog(page).getByRole("heading", { name: "Saved booking request" }),
  ).toBeVisible();
  await expect(dialog(page).getByLabel("Phone number")).toHaveCount(0);
  await dialog(page)
    .getByRole("button", { name: "Return to the original customer account" })
    .click();
  await signIn(page, dialog(page));
  await expect(dialog(page).getByLabel("Event type")).toHaveValue(
    "Private manual draft",
  );
  await page.request.post("/v1/auth/logout");
});
