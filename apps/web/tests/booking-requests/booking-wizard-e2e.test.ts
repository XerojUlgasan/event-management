import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { OrganizerCatalogItem } from "@event-management/contracts/organizer-catalog";
import { expect, test, type Browser, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const slug = "dapithapon-coastal-events";

const starterPackage = `/o/${slug}/packages/dapithapon-sunset-dinner-reception`;

async function login(page: Page, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const posted = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const response = await posted;
  expect(response.ok(), `Login failed with HTTP ${response.status()}`).toBe(true);

  return new URL("/v1/", response.url());
}

async function catalogFixture(browser: Browser, baseURL: string) {
  const target = new URL(baseURL);
  expect(target.hostname).toMatch(/^127\./);
  const checkout = fileURLToPath(new URL("../../../../", import.meta.url));
  const inventory = JSON.parse(
    execFileSync(process.execPath, ["scripts/room.mjs", "inventory"], {
      cwd: checkout,
      encoding: "utf8",
    }),
  ) as {
    rooms: {
      state: string;
      path: string;
      web: string;
      api: string;
      project: string;
    }[];
  };

  const room = inventory.rooms.find(
    (item) =>
      item.state === "ready" &&
      item.path === checkout.replace(/\/$/, "") &&
      new URL(item.web).origin === target.origin &&
      /^room-[a-z0-9-]+$/.test(item.project),
  );

  if (!room)
    throw new Error("A ready local room serving this checkout is required");

  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto("/login");
  const api = await login(page, fixtures.organizerAdminEmails.dapithapon);
  expect(api.origin).toBe(new URL(room.api).origin);
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));
  const me = await page.request.get(new URL("me", api).href);
  expect(me.ok()).toBe(true);
  expect((await me.json()).organizerMemberships).toEqual(
    expect.arrayContaining([expect.objectContaining({ slug, role: "admin" })]),
  );
  const headers = { "X-Organizer-Slug": slug };
  const list = await page.request.get(
    new URL(`organizers/${slug}/catalog`, api).href,
  );
  expect(list.ok()).toBe(true);
  const existing = (await list.json()).items as OrganizerCatalogItem[];

  const packageVenue = existing.find(
    ({ slug }) => slug === "dapithapon-beach-house",
  )!;

  const suffix = crypto.randomUUID().slice(0, 6);
  const photo = await readFile(
    fileURLToPath(new URL("../../public/images/wedding.jpg", import.meta.url)),
  );

  const create = async (path: string, fields: Record<string, unknown>) => {
    const uploaded = await page.request.post(
      new URL("admin/catalog-media", api).href,
      {
        headers,
        multipart: {
          file: {
            name: "wedding.jpg",
            mimeType: "image/jpeg",
            buffer: photo,
          },
        },
      },
    );
    expect(uploaded.status(), await uploaded.text()).toBe(201);
    const media = await uploaded.json();
    const response = await page.request.post(new URL(path, api).href, {
      headers,
      data: {
        ...fields,
        thumbnailMediaId: media.id,
        galleryMediaIds: [media.id],
      },
    });
    expect(response.status(), await response.text()).toBe(201);

    return (await response.json()) as {
      id: string;
      name: string;
      slug: string;
      serviceVersionId?: string;
    };
  };

  try {
    const alternate = await create("admin/venues", {
      name: `Terrace ${suffix}`,
      description: "Booking wizard test venue.",
      location: "San Juan",
      locationPin: { latitude: 14.6019, longitude: 121.0355 },
      locationConfirmed: true,
      maxGuests: 80,
      fixedPricePesos: 10000,
      includedMinutes: 300,
      overtimeRateMinor: 100000,
      published: true,
    });

    const addService = (
      name: string,
      includedPax: number,
      hours?: { includedMinutes: number; extraHourRateMinor: number },
    ) =>
      create("admin/organizer-catalog/services", {
        name: `${name} ${suffix}`,
        description: "Booking wizard test service.",
        pricingMode: "base_excess",
        basePriceMinor: 100000,
        includedPax,
        extraPaxRateMinor: 10000,
        ...hours,
      });

    const booth = await addService("Photo booth", 50);
    expect(booth.serviceVersionId).toBeTruthy();
    const dessert = await addService("Dessert Bar", 100, {
      includedMinutes: 180,
      extraHourRateMinor: 100000,
    });
    const reception = await create("admin/organizer-catalog/packages", {
      name: `Reception ${suffix}`,
      description: "Booking wizard test package.",
      maxGuests: 50,
      durationMinutes: 300,
      venueId: packageVenue.id,
      price: { kind: "fixed", currency: "PHP", amountMinor: 14800000 },
      contents: { inclusions: [], exclusions: [] },
      services: [
        {
          serviceId: booth.id,
          serviceVersionId: booth.serviceVersionId!,
          useStandaloneConfig: true,
          pricingMode: null,
          rateUnit: null,
          basePriceMinor: null,
          includedPax: null,
          includedMinutes: null,
          allowExtraGuests: false,
          extraPaxRateMinor: null,
          allowExtraHours: false,
          extraHourRateMinor: null,
          sortOrder: 0,
        },
      ],
      addons: [
        { id: "guest", label: "Extra guest", unit: "guest", priceMinor: 65000 },
        { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 300000 },
        { id: "album", label: "Photo album", unit: "item", priceMinor: 150000 },
      ],
    });

    return { reception, alternate, packageVenue, booth, dessert };
  } finally {
    await context.close();
  }
}

async function signIn(page: Page, customerIndex: number) {
  await page.goto("/login");
  const api = await login(page, fixtures.customerEmails[customerIndex]!);
  await page.waitForURL((url) => url.pathname.startsWith("/app/"));
  const me = await page.request.get(new URL("me", api).href);
  expect(me.ok()).toBe(true);
  expect((await me.json()).role).toBe("customer");

  return api;
}

async function scheduleDay(
  page: Page,
  start: "Tomorrow" | "In a week",
  time = "14:00",
) {
  await page.getByRole("button", { name: /^Start date:/ }).click();
  await page
    .getByRole("dialog", { name: "Choose start date" })
    .getByRole("button", { name: start, exact: true })
    .click();
  await page.getByLabel("Start time", { exact: true }).fill(time);
  await expect(page.getByLabel("End time", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Done", exact: true }).click();
}

async function enterDetails(page: Page, specialRequests?: string) {
  const wizard = page.getByRole("dialog", { name: "Tell us about your event" });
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
      wizard.getByRole("button", { name: "Add note for special requests" }),
    ).toBeFocused();
  }

  await wizard.getByRole("button", { name: "Continue" }).click();
}

async function quantity(page: Page, name: string, value: string) {
  const input = page
    .locator(".booking-wizard")
    .getByRole("spinbutton", { name, exact: true });
  await input.fill(value);
  await input.press("Tab");
}

async function submitInquiry(page: Page, api: URL) {
  const posted = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/v1\/organizers\/[^/]+\/inquiries$/.test(
        new URL(response.url()).pathname,
      ),
  );

  await page.getByRole("button", { name: "Submit Booking Request" }).click();
  const response = await posted;
  expect(response.ok(), await response.text()).toBe(true);
  const receipt = await response.json();
  await expect(
    page.getByRole("dialog", { name: "Inquiry sent" }),
  ).toBeVisible();
  const result = await page.request.get(
    new URL(`booking-requests/${receipt.inquiryId}`, api).href,
  );
  expect(result.ok()).toBe(true);

  return {
    booking: (await result.json()).bookingRequest,
    payload: response.request().postDataJSON(),
  };
}

async function openPackageWizard(page: Page, path: string, action: string) {
  await page.goto(path);
  const trigger = page.getByRole("button", { name: action, exact: true });
  await expect(
    trigger.locator("xpath=ancestor::astro-island"),
  ).not.toHaveAttribute("ssr", "");
  await trigger.click();
}

async function openTwoDaySchedule(page: Page, specialRequests?: string) {
  await openPackageWizard(page, starterPackage, "Inquire about this package");
  await enterDetails(page, specialRequests);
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
    await expect(add).toBeFocused();
    await expect(note).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await schedule.getByRole("button", { name: /^Day 2/ }).click();
    await add.click();
    await expect(note).toHaveValue("");
    await schedule.getByRole("button", { name: /^Day 1/ }).click();
    await expect(add).toHaveAttribute("aria-expanded", "false");
    await add.click();
    await expect(note).toHaveValue("Bring flowers");
    await note.fill("");
    await edit.click();
    await expect(add).toHaveAttribute("aria-expanded", "false");
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});

test("package page through sign-in, two-day estimate and sent inquiry", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(12_000);
  const { reception, alternate, packageVenue, booth } = await catalogFixture(
    browser,
    baseURL!,
  );
  await openPackageWizard(
    page,
    `/o/${slug}/packages/${reception.slug}`,
    "Inquire about this package",
  );
  await expect(page.locator(".wizard-kept-estimate")).toHaveCount(0);
  await page.getByRole("button", { name: "Close booking request" }).click();

  const estimateCard = page.locator(".catalog-detail-aside");

  for (const [label, count] of [
    ["Extra guest", "15"],
    ["Extra hour", "2"],
  ]) {
    const input = estimateCard.getByRole("spinbutton", {
      name: label,
      exact: true,
    });
    await input.fill(count);
    await input.press("Tab");
  }

  await expect(
    estimateCard.getByText("₱163,750", { exact: true }),
  ).toBeVisible();
  await estimateCard
    .getByRole("button", { name: "Inquire with this estimate" })
    .click();
  await expect(page.locator(".wizard-kept-estimate")).toContainText(
    "65 guests",
  );
  await expect(page).toHaveURL(/inquiry=resume/);
  await page.reload();
  await expect(page.locator(".wizard-kept-estimate")).toContainText(
    "65 guests",
  );
  await enterDetails(page, "Use the garden entrance");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Add note" }).click();
  await page
    .getByLabel("Note (optional)", { exact: true })
    .fill("Bring flowers");
  await page.getByRole("button", { name: "Edit note" }).click();
  await scheduleDay(page, "Tomorrow");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(
    page
      .locator(".booking-wizard .ui-workspace-side")
      .getByRole("heading", { name: reception.name }),
  ).toBeVisible();
  await expect(
    page.getByRole("spinbutton", { name: "Additional guests", exact: true }),
  ).toHaveValue("15");
  await expect(
    page.getByRole("spinbutton", { name: "Additional hours", exact: true }),
  ).toHaveValue("2");
  await expect(page.getByText(/7 hours total/)).toBeVisible();
  await expect(page.locator(".wizard-estimate")).toContainText("₱163,750");
  await quantity(page, "Photo album", "1");
  await expect(page.getByText("65 guests total")).toBeVisible();
  await expect(page.getByText(/holds up to 50|package capacity/i)).toHaveCount(
    0,
  );
  await page
    .getByRole("navigation", { name: "Booking progress" })
    .getByRole("button", { name: /Event days/ })
    .click();
  await page.getByRole("button", { name: "Add one event day" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await scheduleDay(page, "In a week", "22:00");
  await page.getByRole("button", { name: "Continue" }).click();
  const shared = page.getByLabel("Apply to all event days");
  await expect(shared).toBeChecked();
  await shared.uncheck();
  await page.getByRole("button", { name: /^Day 2/ }).click();
  await expect(
    page
      .locator(".booking-wizard")
      .getByRole("spinbutton", { name: "Photo album", exact: true }),
  ).toHaveValue("0");
  await expect(
    page.getByRole("spinbutton", { name: "Additional guests", exact: true }),
  ).toHaveValue("15");
  await expect(
    page.getByRole("spinbutton", { name: "Additional hours", exact: true }),
  ).toHaveValue("2");

  await page.getByRole("button", { name: "Change venue" }).click();
  await expect(
    page.getByRole("radio", { name: /Dapithapon Courtyard/ }),
  ).toBeDisabled();
  await page.getByRole("radio", { name: new RegExp(alternate.name) }).click();
  const venueHours = page.getByLabel("Hours at this venue");
  await expect(venueHours).toHaveValue("7");
  await expect(
    page.getByText(
      "The organizer will review the price for your venue change.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Change venue" }).click();
  await page
    .getByRole("dialog", { name: "Your selections" })
    .getByRole("radio", { name: new RegExp(packageVenue.name) })
    .click();
  await expect(
    page
      .getByRole("dialog", { name: "Your selections" })
      .getByRole("button", { name: new RegExp("View " + packageVenue.name) }),
  ).toBeVisible();
  await expect(venueHours).toHaveCount(0);
  await page.getByRole("button", { name: "Change venue" }).click();
  await page.getByRole("radio", { name: new RegExp(alternate.name) }).click();
  await page.getByLabel(`Additional guests for ${booth.name}`).fill("10");

  await shared.click();
  const warning = page.getByRole("dialog", { name: /Apply Day 1 choices/ });
  await expect(warning).toBeVisible();
  await warning.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(shared).not.toBeChecked();
  await expect(venueHours).toHaveValue("7");
  await expect(
    page.getByLabel(`Additional guests for ${booth.name}`),
  ).toHaveValue("10");

  await page.getByRole("button", { name: "Review request" }).click();
  const review = page.getByRole("dialog", {
    name: "Review your booking request",
  });
  await expect(review.getByText(/2:00 PM.*9:00 PM/)).toBeVisible();
  await expect(review.getByText(/10:00 PM.*5:00 AM/)).toBeVisible();
  const estimate = review.getByRole("region", { name: "Booking estimate" });
  await expect(estimate.getByText(/Photo album/)).toHaveCount(1);
  await expect(estimate.getByText("Estimated total")).toBeVisible();
  await expect(estimate.getByText("₱342,000")).toBeVisible();

  await review.getByRole("button", { name: "Sign in to continue" }).click();
  const api = await login(page, fixtures.customerEmails[0]!);
  const me = await page.request.get(new URL("me", api).href);
  expect(me.ok()).toBe(true);
  expect((await me.json()).role).toBe("customer");
  await expect(estimate.getByText("₱342,000")).toBeVisible();

  const { booking, payload } = await submitInquiry(page, api);
  expect(booking.eventDays).toHaveLength(2);
  expect(booking.inquiryDetails.notes).toBe("Use the garden entrance");
  expect(payload.requestedDays[0].notes).toBe("Bring flowers");
  expect(payload.requestedDays[1].notes).toBeUndefined();
  expect(booking.eventDays[0]).toMatchObject({
    guestCount: 65,
    packageId: reception.id,
    venueIsSeparate: false,
    venueExcessMinutes: 0,
  });
  expect(booking.eventDays[1]).toMatchObject({
    guestCount: 65,
    packageId: reception.id,
    venueId: alternate.id,
    venueExcessMinutes: 120,
  });
  expect(
    booking.eventDays[0].packageAddons.map(
      ({ addonId, id }: { addonId?: string; id: string }) => addonId ?? id,
    ),
  ).toEqual(expect.arrayContaining(["hour", "album"]));
  expect(booking.eventDays[1].packageAddons).toMatchObject([
    { id: "hour", quantity: 2 },
  ]);
  expect(
    payload.requestedDays[0].services.find(
      ({ serviceId }: { serviceId: string }) => serviceId === booth.id,
    ).requestedPax,
  ).toBe(50);
  expect(booking.eventDays[1].services).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ serviceId: booth.id, requestedPax: 60 }),
    ]),
  );
  expect(
    Date.parse(booking.eventDays[1].endDate) -
      Date.parse(booking.eventDays[1].date),
  ).toBe(86_400_000);
  await page.request.post(new URL("auth/logout", api).href);
});

test("service-only submission after removing a package accepts capped default guests", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(12_000);
  const { reception, dessert } = await catalogFixture(browser, baseURL!);
  const api = await signIn(page, 1);

  try {
    await openPackageWizard(
      page,
      `/o/${slug}/packages/${reception.slug}`,
      "Inquire about this package",
    );
    await enterDetails(page);
    await page.getByRole("button", { name: "Continue" }).click();
    await scheduleDay(page, "Tomorrow");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Change package" }).click();
    await page
      .getByRole("button", { name: "Remove package", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Your selections" })
      .getByRole("spinbutton", { name: "Expected guests", exact: true })
      .fill("150");
    await page.getByRole("button", { name: "Add service" }).click();
    await page
      .getByRole("checkbox", { name: new RegExp(dessert.name) })
      .check();
    const guests = page.getByLabel(`Guests for ${dessert.name}`);
    await expect(guests).toHaveValue("150");
    await guests.fill("130");
    await page.getByRole("button", { name: "Review request" }).click();
    const { booking } = await submitInquiry(page, api);
    expect(booking.eventDays[0]).toMatchObject({
      startsAt: expect.any(String),
      endsAt: null,
      packageId: null,
      guestCount: 150,
    });
    expect(booking.eventDays[0].services).toMatchObject([
      { serviceId: dessert.id, requestedPax: 130 },
    ]);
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

test("marketplace service and storefront venue estimates carry their own quantities", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(60_000);
  const { dessert, alternate } = await catalogFixture(browser, baseURL!);

  for (const { path, field, value, wizardField, wizardValue, total } of [
    {
      path: `/services/${dessert.slug}?catalogId=${dessert.id}`,
      field: "Service guests",
      value: "110",
      wizardField: `Guests for ${dessert.name}`,
      wizardValue: "110",
      total: "₱2,000",
    },
    {
      path: `/services/${dessert.slug}?catalogId=${dessert.id}`,
      field: "Hours",
      value: "3.5",
      wizardField: `Additional hours for ${dessert.name}`,
      wizardValue: "0.5",
      total: "₱2,000",
    },
    {
      path: `/o/${slug}/venues/${alternate.slug}`,
      field: "Extra hours",
      value: "2",
      wizardField: "Hours at this venue",
      wizardValue: "7",
      total: "₱12,000",
    },
  ]) {
    const context = await browser.newContext({ baseURL });

    try {
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      await page.goto(path);
      const trigger = page.getByRole("button", {
        name: "Inquire with this estimate",
      });
      await expect(
        trigger.locator("xpath=ancestor::astro-island"),
      ).not.toHaveAttribute("ssr", "");
      const card = page.locator(".catalog-detail-aside");
      const fieldInput = card.getByRole("spinbutton", {
        name: field,
        exact: true,
      });
      await fieldInput.fill(value);
      await fieldInput.press("Tab");
      await expect(card.getByText(total, { exact: true })).toBeVisible();
      await trigger.click();
      await enterDetails(page);
      await page.getByRole("button", { name: "Continue" }).click();
      await scheduleDay(page, "Tomorrow");
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByLabel(wizardField, { exact: true })).toHaveValue(
        wizardValue,
      );
      await expect(page.locator(".wizard-estimate")).toContainText(total);
    } finally {
      await context.close();
    }
  }
});

test("custom planning stays separate from an abandoned customer package", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const api = await signIn(page, 1);
  const path = `/o/${slug}/packages/dapithapon-collection-birthday-playroom-party`;
  const wizard = page.locator("dialog.booking-wizard");
  const contact = wizard.getByLabel("Contact name");

  const button = (name: string) =>
    wizard.getByRole("button", { name, exact: true });

  try {
    await openPackageWizard(page, path, "Inquire about this package");
    await contact.fill("Mika Reyes");
    await expect(wizard.getByRole("complementary")).toContainText(
      "Birthday Playroom Party",
    );
    await button("Close booking request").click();

    await openPackageWizard(page, `/o/${slug}`, "Plan a custom event");
    await expect(contact).toHaveValue("");
    await expect(button("Preview")).toHaveCount(0);
    await expect(wizard.getByRole("complementary")).toHaveCount(0);
    await enterDetails(page);
    await button("Continue").click();
    await scheduleDay(page, "In a week");
    await button("Continue").click();
    await expect(button("Choose a package")).toBeVisible();
    await expect(button("Preview")).toHaveCount(0);
    await button("Choose a package").click();
    await wizard
      .getByRole("radio", { name: /Birthday Playroom Party/ })
      .click();
    await expect(button("Preview")).toBeVisible();
    await button("Change package").click();
    await wizard
      .getByRole("radio", { name: /Christening Family Lunch/ })
      .click();
    await expect(wizard.locator(".wizard-estimate")).toContainText("₱75,500");
    await button("Remove package").click();
    await expect(button("Preview")).toHaveCount(0);
    await expect(button("Choose a package")).toBeVisible();
    await expect(button("Undo")).toBeFocused();
    await button("Undo").press("Enter");
    await expect(wizard.locator(".wizard-estimate")).toContainText("₱75,500");
    await expect(button("Preview")).toBeVisible();
    await button("Close booking request").click();

    await openPackageWizard(page, path, "Inquire about this package");
    await expect(contact).toHaveValue("Mika Reyes");
    await expect(wizard.getByRole("complementary")).toContainText(
      "Birthday Playroom Party",
    );
  } finally {
    await page.request.post(new URL("auth/logout", api).href);
  }
});

test("listing preview, full screen and mobile keep the same inquiry", async ({
  page,
}) => {
  test.setTimeout(60000);
  const path = `/o/${slug}/packages/dapithapon-collection-birthday-playroom-party`;
  await openPackageWizard(page, path, "Inquire about this package");
  const dialog = page.locator("dialog.booking-wizard");
  const preview = dialog.getByRole("complementary", { name: "Preview" });

  const button = (name: string | RegExp) =>
    dialog.getByRole("button", { name, exact: typeof name === "string" });

  const packageTitle = preview.getByRole("heading", {
    name: /Birthday Playroom Party/,
  });
  await expect(packageTitle).toBeVisible();
  await expect(preview).toContainText("34 guests included");
  await expect(preview.getByRole("spinbutton")).toHaveCount(0);
  await expect(preview.getByRole("button", { name: /Inquire/ })).toHaveCount(0);
  const original = page.url();
  const loads: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) loads.push(frame.url());
  });
  await button("Continue").click();
  await expect(
    dialog.getByRole("heading", { name: "Tell us about your event" }),
  ).toBeVisible();
  await dialog.getByRole("radio", { name: "Birthday" }).check();
  await dialog.getByLabel("Contact name").fill("Mika Reyes");
  await dialog.getByLabel("Phone number").fill("09170000000");
  await button("Continue").click();
  await button("Continue").click();
  await scheduleDay(page, "In a week", "15:00");
  await button("Continue").click();
  await expect(
    dialog.getByRole("heading", { name: "Your selections" }),
  ).toBeVisible();
  await expect(dialog.locator(".wizard-estimate")).toContainText("₱48,500");
  await button("Increase Additional guests").click();
  await expect(dialog.locator(".wizard-estimate")).toContainText("₱49,150");
  const bar = "Dapithapon Collection: Cocktail and Mocktail Bar";
  const first = dialog.locator('.choice-panel[data-kind="services"]').first();
  await expect(first).toContainText(bar);
  await button("Add one hour for " + bar).click();
  await expect(first).toContainText(bar);
  await expect(dialog.locator(".wizard-estimate")).toContainText("₱51,350");
  await button("Add note for " + bar).click();
  const notes = dialog.getByLabel(`Notes for ${bar} (optional)`);
  await expect(notes).toBeFocused();
  await notes.fill("Serve mocktails first.");
  await notes.press("Escape");
  await expect(button("Edit note for " + bar)).toBeFocused();
  await button("Edit " + bar).click();
  await expect(dialog.getByLabel("Additional hours for " + bar)).toBeHidden();
  await button("Edit " + bar).click();
  await expect(dialog.getByLabel("Additional hours for " + bar)).toHaveValue(
    "1",
  );
  await button(/View .*Live Acoustic Duo/).click();
  await expect(
    preview.getByRole("heading", { name: /Live Acoustic Duo/ }),
  ).toBeVisible();
  await expect(preview).toContainText("Included in package");
  await button("Full screen").click();
  await expect(dialog).toHaveAttribute("data-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(button("Full screen")).toBeVisible();
  await button("Preview").click();
  await expect(preview).toBeHidden();
  await button(/View Dapithapon Courtyard/).click();
  await expect(
    preview.getByRole("heading", { name: "Dapithapon Courtyard" }),
  ).toBeVisible();
  await button("Back to package").click();
  await expect(packageTitle).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(preview).toBeHidden();
  await button("Preview").click();
  await expect(packageTitle).toBeVisible();
  await button("Request").click();
  await expect(
    dialog.getByRole("spinbutton", { name: "Additional guests", exact: true }),
  ).toHaveValue("1");
  await button("Review request").click();
  await expect(
    dialog.getByRole("heading", { name: "Review your booking request" }),
  ).toBeVisible();
  const receipt = dialog.getByRole("region", { name: "Booking estimate" });
  await expect(receipt.getByText(bar, { exact: true })).toHaveCount(1);
  await expect(receipt).toContainText("Serve mocktails first.");
  await expect(receipt).toContainText("Extra hours × 1");
  await expect(receipt.locator(".wizard-grand-estimate")).toContainText(
    "₱51,350",
  );
  await expect(receipt.locator(".wizard-day-estimate")).toHaveCount(0);
  expect(await receipt.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await expect(page).toHaveURL(original);
  expect(loads).toEqual([]);
});

test("guest retains private and help venues through sign-in", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const { reception, packageVenue } = await catalogFixture(browser, baseURL!);
  await openPackageWizard(
    page,
    `/o/${slug}/packages/${reception.slug}`,
    "Inquire about this package",
  );
  await enterDetails(page);
  await page.getByLabel("Number of event days").fill("2");
  await page.getByRole("button", { name: "Continue" }).click();
  await scheduleDay(page, "Tomorrow");
  await expect(page.getByRole("button", { name: /^Day 2/ })).toHaveAttribute("aria-expanded", "true");
  await scheduleDay(page, "In a week");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Apply to all event days").uncheck();

  const choices = page.getByRole("dialog", { name: "Your selections" });
  await expect(choices.getByRole("button", { name: /^Day 1/ })).toHaveAttribute("aria-pressed", "true");
  await choices.getByRole("spinbutton", { name: "Expected guests", exact: true }).fill("35");
  await expect(choices.getByRole("button", { name: "Change package" })).toBeVisible();
  // Explicitly activate the already selected default with both input methods.
  await choices.getByRole("button", { name: "Change venue" }).click();
  const defaultVenue = choices.getByRole("radio", {
    name: new RegExp(packageVenue.name),
  });
  await expect(defaultVenue).toBeChecked();
  await defaultVenue.focus();
  await page.keyboard.press("Space");
  await expect(defaultVenue).toHaveCount(0);
  await choices.getByRole("button", { name: "Change venue" }).click();
  await choices.getByRole("radio", { name: "I have my own venue" }).click();
  await expect(choices.getByText("Customer-provided venue", { exact: true })).toBeVisible();
  await expect(choices.getByLabel("Venue name", { exact: true })).toBeVisible();
  await expect(choices.getByLabel("Venue address", { exact: true })).toBeVisible();
  await choices.getByRole("button", { name: "Next day" }).click();
  await expect(choices.getByLabel("Venue name", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(choices.getByLabel("Venue address", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await choices
    .getByLabel("Venue name", { exact: true })
    .fill("  Private hotel  ");
  await choices
    .getByLabel("Venue address", { exact: true })
    .fill("  Private address  ");
  await choices.getByRole("button", { name: "Next day" }).click();
  await expect(choices.getByRole("button", { name: /^Day 2/ })).toHaveAttribute("aria-pressed", "true");
  await choices.getByRole("spinbutton", { name: "Expected guests", exact: true }).fill("35");
  await expect(choices.getByRole("button", { name: "Change package" })).toBeVisible();
  await choices.getByRole("button", { name: "Change venue" }).click();
  await choices
    .getByRole("radio", { name: new RegExp(packageVenue.name) })
    .click();
  await choices.getByRole("button", { name: "Change venue" }).click();
  await choices
    .getByRole("radio", { name: "I need help finding a venue" })
    .click();
  await expect(choices.getByText("Help finding a venue requested", { exact: true })).toBeVisible();
  await expect(choices.getByLabel("Venue name", { exact: true })).toHaveCount(0);
  await choices.getByRole("button", { name: "Review request" }).click();
  const review = page.getByRole("dialog", {
    name: "Review your booking request",
  });
  const reviewDays = review.getByRole("region", { name: "Booking estimate" }).locator(":scope > article");
  await expect(reviewDays).toHaveCount(2);
  await expect(reviewDays.nth(0)).toContainText("Customer-provided venue");
  await expect(reviewDays.nth(0)).toContainText("Private hotel");
  await expect(reviewDays.nth(1)).toContainText("Help finding a venue requested");
  await review.getByRole("button", { name: "Sign in to continue" }).click();
  const api = await login(page, fixtures.customerEmails[0]!);
  const me = await page.request.get(new URL("me", api).href);
  expect(me.ok()).toBe(true);
  expect((await me.json()).role).toBe("customer");
  await expect(reviewDays.nth(0)).toContainText("Private hotel");
  await expect(reviewDays.nth(1)).toContainText("Help finding a venue requested");
  const { booking } = await submitInquiry(page, api);
  expect(booking.eventDays[0]).toMatchObject({
    venueKind: "customer_provided",
    customerVenue: {
      name: "Private hotel",
      address: "Private address",
      instructions: null,
    },
  });
  expect(booking.eventDays[1]).toMatchObject({
    venueKind: "help_requested",
    customerVenue: null,
  });
});

for (const activation of ["implicit", "mouse", "keyboard"] as const) {
  test(`package removal handles the ${activation} venue choice`, async ({
    page,
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const { reception, packageVenue } = await catalogFixture(browser, baseURL!);
    await openPackageWizard(
      page,
      `/o/${slug}/packages/${reception.slug}`,
      "Inquire about this package",
    );
    await enterDetails(page);
    await page.getByRole("button", { name: "Continue" }).click();
    await scheduleDay(page, "Tomorrow");
    await page.getByRole("button", { name: "Continue" }).click();

    if (activation !== "implicit") {
      await page.getByRole("button", { name: "Change venue" }).click();
      const venue = page.getByRole("dialog", { name: "Your selections" }).getByRole("radio", {
        name: new RegExp(packageVenue.name),
      });
      await expect(venue).toBeChecked();

      if (activation === "keyboard") {
        await venue.focus();
        await page.keyboard.press("Space");
      } else {
        await venue.click();
      }

      await expect(venue).toHaveCount(0);
    }

    await page.getByRole("button", { name: "Change package" }).click();
    await page
      .getByRole("button", { name: "Remove package", exact: true })
      .click();
    const selections = page.getByRole("dialog", { name: "Your selections" });

    if (activation === "implicit") {
      await expect(
        selections.getByRole("button", { name: "Choose a venue" }),
      ).toBeVisible();
    } else {
      await expect(
        selections.getByRole("button", { name: "Remove venue" }),
      ).toBeVisible();
      await expect(selections).toContainText(packageVenue.name);
    }
  });
}
