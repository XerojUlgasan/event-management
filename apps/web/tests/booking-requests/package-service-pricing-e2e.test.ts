import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { OrganizerCatalogItem } from "@event-management/contracts/organizer-catalog";
import { expect, test, type Browser, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const slug = "luntian-studio-events";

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
  expect(response.ok()).toBe(true);

  return new URL("/v1/", response.url());
}

async function catalogFixture(browser: Browser, baseURL: string) {
  const target = new URL(baseURL);
  expect(target.hostname).toMatch(/^127\./);
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto("/login");
  const api = await login(page, fixtures.organizerAdminEmails.luntian);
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
    ({ collection, maxGuests }) =>
      collection === "venues" && (maxGuests ?? 0) >= 120,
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
      updatedAt: string;
    };
  };

  try {
    const alternate = await create("admin/venues", {
      name: `Terrace ${suffix}`,
      description: "Booking wizard test venue.",
      location: "San Juan",
      locationPin: { latitude: 14.6019, longitude: 121.0355 },
      locationConfirmed: true,
      maxGuests: 60,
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

    const ownService = await addService("Own service", 50);
    const ownPackage = await create("admin/organizer-catalog/packages", {
      name: `Own package ${suffix}`,
      description: "Own settings booking test.",
      maxGuests: 50,
      durationMinutes: 300,
      venueId: packageVenue.id,
      price: { kind: "fixed", currency: "PHP", amountMinor: 14800000 },
      contents: { inclusions: [], exclusions: [] },
      services: [
        {
          serviceId: ownService.id,
          serviceVersionId: ownService.serviceVersionId,
          useStandaloneConfig: false,
          pricingMode: "base_excess",
          rateUnit: null,
          basePriceMinor: 0,
          includedPax: 50,
          includedMinutes: null,
          allowExtraGuests: true,
          extraPaxRateMinor: 8000,
          allowExtraHours: false,
          extraHourRateMinor: null,
          sortOrder: 0,
        },
      ],
    });
    const noExtras = await create("admin/organizer-catalog/packages", {
      name: `No extras ${suffix}`,
      description: "No extra guests.",
      maxGuests: 50,
      durationMinutes: 300,
      venueId: packageVenue.id,
      price: { kind: "fixed", currency: "PHP", amountMinor: 14800000 },
      contents: { inclusions: [], exclusions: [] },
      services: [
        {
          serviceId: ownService.id,
          serviceVersionId: ownService.serviceVersionId,
          useStandaloneConfig: false,
          pricingMode: "base_excess",
          rateUnit: null,
          basePriceMinor: 0,
          includedPax: 50,
          includedMinutes: null,
          allowExtraGuests: false,
          extraPaxRateMinor: null,
          allowExtraHours: false,
          extraHourRateMinor: null,
          sortOrder: 0,
        },
      ],
    });
    const edited = await page.request.put(
      new URL(`admin/organizer-catalog/services/${ownService.id}`, api).href,
      {
        headers,
        data: {
          name: ownService.name,
          description: "Booking wizard test service.",
          pricingMode: "base_excess",
          basePriceMinor: 100000,
          includedPax: 50,
          extraPaxRateMinor: 12000,
          expectedUpdatedAt: ownService.updatedAt,
        },
      },
    );
    expect(edited.status(), await edited.text()).toBe(200);
    const bothService = await addService("Both units", 50, {
      includedMinutes: 300,
      extraHourRateMinor: 100000,
    });
    const bothPackage = await create("admin/organizer-catalog/packages", {
      name: `Both package ${suffix}`,
      description: "Both units booking test.",
      maxGuests: 50,
      durationMinutes: 360,
      venueId: packageVenue.id,
      price: { kind: "fixed", currency: "PHP", amountMinor: 14800000 },
      contents: { inclusions: [], exclusions: [] },
      addons: [
        { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 200000 },
      ],
      services: [
        {
          serviceId: bothService.id,
          serviceVersionId: bothService.serviceVersionId,
          useStandaloneConfig: false,
          pricingMode: "base_excess",
          rateUnit: null,
          basePriceMinor: 0,
          includedPax: 50,
          includedMinutes: 300,
          allowExtraGuests: true,
          extraPaxRateMinor: 50000,
          allowExtraHours: true,
          extraHourRateMinor: 1000000,
          sortOrder: 0,
        },
      ],
    });
    const rateService = await create("admin/organizer-catalog/services", {
      name: `Rate service ${suffix}`,
      description: "Rate only booking service.",
      pricingMode: "rate",
      rateUnit: "pax",
      basePriceMinor: 30000,
    });
    const ratePackage = await create("admin/organizer-catalog/packages", {
      name: `Rate package ${suffix}`,
      description: "Rate only booking test.",
      maxGuests: 50,
      durationMinutes: 300,
      venueId: packageVenue.id,
      price: { kind: "fixed", currency: "PHP", amountMinor: 14800000 },
      contents: { inclusions: [], exclusions: [] },
      services: [
        {
          serviceId: rateService.id,
          serviceVersionId: rateService.serviceVersionId,
          useStandaloneConfig: false,
          pricingMode: "base_excess",
          rateUnit: null,
          basePriceMinor: 0,
          includedPax: 50,
          includedMinutes: null,
          allowExtraGuests: true,
          extraPaxRateMinor: 30000,
          allowExtraHours: false,
          extraHourRateMinor: null,
          sortOrder: 0,
        },
      ],
    });
    const rateEdited = await page.request.put(
      new URL(`admin/organizer-catalog/services/${rateService.id}`, api).href,
      {
        headers,
        data: {
          name: rateService.name,
          description: "Rate only booking service.",
          pricingMode: "rate",
          rateUnit: "pax",
          basePriceMinor: 35000,
          expectedUpdatedAt: rateService.updatedAt,
        },
      },
    );
    expect(rateEdited.status(), await rateEdited.text()).toBe(200);

    return {
      reception,
      alternate,
      packageVenue,
      booth,
      dessert,
      ownPackage,
      ownService,
      noExtras,
      bothService,
      bothPackage,
      rateService,
      ratePackage,
    };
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

test("a followed service adds only its excess guest charge to a booking", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const {
    reception,
    booth,
    ownPackage,
    ownService,
    noExtras,
    bothService,
    bothPackage,
    rateService,
    ratePackage,
  } = await catalogFixture(browser, baseURL!);
  const api = await signIn(page, 1);
  await openPackageWizard(
    page,
    `/o/${slug}/packages/${reception.slug}`,
    "Inquire about this package",
  );
  await enterDetails(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await scheduleDay(page, "Tomorrow");
  await page.getByRole("button", { name: "Continue" }).click();
  await quantity(page, "Expected guests", "50");
  await page.getByLabel(`Additional guests for ${booth.name}`).fill("10");
  await expect(page.locator(".wizard-estimate")).toContainText("₱149,000");
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(
    page.getByRole("dialog", { name: "Review your booking request" }),
  ).toContainText("₱149,000");
  const { booking } = await submitInquiry(page, api);
  expect(booking.eventDays[0].services).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ serviceId: booth.id, requestedPax: 60 }),
    ]),
  );
  await openPackageWizard(
    page,
    `/o/${slug}/packages/${ownPackage.slug}`,
    "Inquire about this package",
  );
  await enterDetails(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await scheduleDay(page, "In a week");
  await page.getByRole("button", { name: "Continue" }).click();
  await quantity(page, "Expected guests", "50");
  await page.getByLabel(`Additional guests for ${ownService.name}`).fill("10");
  await expect(page.locator(".wizard-estimate")).toContainText("₱148,800");
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(
    page.getByRole("dialog", { name: "Review your booking request" }),
  ).toContainText("₱148,800");
  const ownBooking = await submitInquiry(page, api);
  expect(ownBooking.booking.eventDays[0].services).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ serviceId: ownService.id, requestedPax: 60 }),
    ]),
  );
  await openPackageWizard(
    page,
    `/o/${slug}/packages/${bothPackage.slug}`,
    "Inquire about this package",
  );
  await enterDetails(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await scheduleDay(page, "In a week");
  await page.getByRole("button", { name: "Continue" }).click();
  await quantity(page, "Expected guests", "50");
  await page.getByLabel(`Additional guests for ${bothService.name}`).fill("10");
  await page.getByLabel(`Additional hours for ${bothService.name}`).fill("2");
  await expect(page.locator(".wizard-estimate")).toContainText(
    "Adjust service hours",
  );
  await quantity(page, "Additional hours", "1");
  await expect(page.locator(".wizard-estimate")).toContainText("₱175,000");
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(
    page.getByRole("dialog", { name: "Review your booking request" }),
  ).toContainText("₱175,000");
  const bothBooking = await submitInquiry(page, api);
  expect(bothBooking.booking.eventDays[0].services).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        serviceId: bothService.id,
        requestedPax: 60,
        requestedHours: 7,
      }),
    ]),
  );
  await openPackageWizard(
    page,
    `/o/${slug}/packages/${ratePackage.slug}`,
    "Inquire about this package",
  );
  await enterDetails(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await scheduleDay(page, "In a week");
  await page.getByRole("button", { name: "Continue" }).click();
  await quantity(page, "Expected guests", "50");
  await page.getByLabel(`Additional guests for ${rateService.name}`).fill("10");
  await expect(page.locator(".wizard-estimate")).toContainText("₱151,000");
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(
    page.getByRole("dialog", { name: "Review your booking request" }),
  ).toContainText("₱151,000");
  const rateBooking = await submitInquiry(page, api);
  expect(rateBooking.booking.eventDays[0].services).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ serviceId: rateService.id, requestedPax: 60 }),
    ]),
  );
  await openPackageWizard(
    page,
    `/o/${slug}/packages/${noExtras.slug}`,
    "Inquire about this package",
  );
  await enterDetails(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await scheduleDay(page, "In a week");
  await page.getByRole("button", { name: "Continue" }).click();
  await quantity(page, "Expected guests", "50");
  await expect(
    page.getByLabel(`Additional guests for ${ownService.name}`),
  ).toHaveCount(0);
  await page.request.post(new URL("auth/logout", api).href);
});
