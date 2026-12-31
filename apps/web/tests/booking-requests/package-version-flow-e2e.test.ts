import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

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

let service: { id: string; slug: string };
let organizerState: Awaited<
  ReturnType<import("@playwright/test").BrowserContext["storageState"]>
>;
let apiBase: string;
let organizerId: string;

test.beforeAll(async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();

  try {
    await page.goto("/login");
    const api = await login(page, fixtures.organizerAdminEmails.luntian);
    apiBase = api.href;
    organizerState = await context.storageState();
    const me = await (await page.request.get(new URL("me", api).href)).json();
    organizerId = me.organizerMemberships.find(
      (item: { slug: string }) => item.slug === "luntian-studio-events",
    ).id;
    const headers = { "X-Organizer-Slug": "luntian-studio-events" };
    const file = await readFile(
      new URL("../../public/images/wedding.jpg", import.meta.url),
    );
    const upload = await page.request.post(
      new URL("admin/catalog-media", api).href,
      {
        headers,
        multipart: {
          file: { name: "wedding.jpg", mimeType: "image/jpeg", buffer: file },
        },
      },
    );
    expect(upload.status(), await upload.text()).toBe(201);
    const media = await upload.json();
    const response = await page.request.post(
      new URL("admin/organizer-catalog/services", api).href,
      {
        headers,
        data: {
          name: `Rate acceptance ${crypto.randomUUID().slice(0, 8)}`,
          description: "Standalone guest pricing.",
          pricingMode: "rate",
          rateUnit: "pax",
          basePriceMinor: 30000,
          thumbnailMediaId: media.id,
          galleryMediaIds: [media.id],
        },
      },
    );
    expect(response.status(), await response.text()).toBe(201);
    service = await response.json();
  } finally {
    await context.close();
  }
});

for (const [name, guests, total, customerIndex] of [
  ["A13 accepts 500 service guests", "500", "₱150,000", 3],
  ["A14 charges five guests at the standalone rate", "5", "₱1,500", 4],
] as const) {
  test(name, async ({ page }) => {
    test.setTimeout(90_000);
    page.setDefaultTimeout(12_000);
    const api = await signIn(page, customerIndex);
    await page.goto(`/services/${service.slug}?catalogId=${service.id}`);
    const aside = page.locator(".catalog-detail-aside");
    const trigger = aside.getByRole("button", {
      name: "Inquire with this estimate",
    });
    await expect(
      trigger.locator("xpath=ancestor::astro-island"),
    ).not.toHaveAttribute("ssr", "");
    const input = aside.getByRole("spinbutton", {
      name: "Service guests",
      exact: true,
    });
    await input.fill(guests);
    await input.press("Tab");
    await expect(aside.getByText(total, { exact: true })).toBeVisible();
    await trigger.click();
    await enterDetails(page);
    await page.getByRole("button", { name: "Continue" }).click();
    await scheduleDay(page, "Tomorrow");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator(".wizard-estimate")).toContainText(total);
    await page.getByRole("button", { name: "Review request" }).click();
    const { booking } = await submitInquiry(page, api);
    expect(booking.eventDays[0].services).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          serviceId: service.id,
          requestedPax: Number(guests),
        }),
      ]),
    );
  });
}

test("A9 confirmation refreshes when another package begins following", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(90000);
  const uiContext = await browser.newContext({
    baseURL,
    storageState: organizerState,
  });
  const apiContext = await browser.newContext({
    baseURL,
    storageState: organizerState,
  });
  const page = await uiContext.newPage();
  page.setDefaultTimeout(12_000);
  const second = await apiContext.newPage();
  const headers = { "X-Organizer-Slug": "luntian-studio-events" };
  const suffix = crypto.randomUUID().slice(0, 8);

  try {
    const upload = async () => {
      const file = await readFile(
        new URL("../../public/images/wedding.jpg", import.meta.url),
      );
      const result = await second.request.post(
        new URL("admin/catalog-media", apiBase).href,
        {
          headers,
          multipart: {
            file: { name: "wedding.jpg", mimeType: "image/jpeg", buffer: file },
          },
        },
      );
      expect(result.status()).toBe(201);

      return (await result.json()).id as string;
    };

    const servicePhoto = await upload();
    const created = await second.request.post(
      new URL("admin/organizer-catalog/services", apiBase).href,
      {
        headers,
        data: {
          name: `Race service ${suffix}`,
          description: "Race test",
          pricingMode: "base_excess",
          basePriceMinor: 100000,
          includedPax: 50,
          extraPaxRateMinor: 10000,
          thumbnailMediaId: servicePhoto,
          galleryMediaIds: [servicePhoto],
        },
      },
    );
    expect(created.status(), await created.text()).toBe(201);
    const svc = await created.json();

    const makePackage = async (name: string) => {
      const photo = await upload();
      const response = await second.request.post(
        new URL("admin/organizer-catalog/packages", apiBase).href,
        {
          headers,
          data: {
            name,
            description: "Race package",
            maxGuests: 50,
            price: { kind: "fixed", currency: "PHP", amountMinor: 1000000 },
            contents: { inclusions: [], exclusions: [] },
            thumbnailMediaId: photo,
            galleryMediaIds: [photo],
            services: [
              {
                serviceId: svc.id,
                serviceVersionId: svc.serviceVersionId,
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
          },
        },
      );
      expect(response.status(), await response.text()).toBe(201);

      return response.json();
    };

    const first = await makePackage(`Race first ${suffix}`);
    await page.goto(`/app/organizers/${organizerId}/catalog`);
    await page
      .getByRole("group", { name: "Catalog categories" })
      .getByRole("button", { name: "Services" })
      .click();
    await page.getByRole("button", { name: `Edit ${svc.name}` }).click();
    const editor = page.getByRole("dialog", { name: "Service editor" });
    await editor.getByRole("tab", { name: /^Add-ons/ }).click();
    await editor.getByLabel("Excess rate per guest").fill("120");
    await editor.getByRole("button", { name: "Save changes" }).click();
    const dialog = page.getByRole("dialog", {
      name: "Packages use this service",
    });
    await expect(dialog).toContainText(first.name);
    const other = await makePackage(`Race second ${suffix}`);
    await dialog.getByRole("button", { name: "Save service" }).click();
    await expect(dialog).toContainText(other.name);
    await expect(dialog).toContainText(first.name);
    const readback = await second.request.get(
      new URL(`admin/organizer-catalog/services/${svc.id}`, apiBase).href,
      { headers },
    );
    expect(readback.ok()).toBe(true);
    expect((await readback.json()).serviceVersionId).toBe(svc.serviceVersionId);
    await dialog.getByRole("button", { name: "Save service" }).click();
    await expect(editor).toBeHidden();
    const after = await second.request.get(
      new URL(`admin/organizer-catalog/services/${svc.id}`, apiBase).href,
      { headers },
    );
    expect((await after.json()).serviceVersionId).not.toBe(
      svc.serviceVersionId,
    );
  } finally {
    await uiContext.close();
    await apiContext.close();
  }
});

test("A16 a booked day moves to the latest package and service versions only when asked", async ({
  browser,
  baseURL,
  page,
}) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({
    baseURL,
    storageState: organizerState,
  });
  const organizer = await context.newPage();
  page.setDefaultTimeout(12_000);
  organizer.setDefaultTimeout(12_000);
  const headers = { "X-Organizer-Slug": "luntian-studio-events" };
  const suffix = crypto.randomUUID().slice(0, 8);

  const send = async (
    method: "post" | "put",
    path: string,
    data: Record<string, unknown>,
    status: number,
  ) => {
    const response = await organizer.request[method](
      new URL(`admin/organizer-catalog/${path}`, apiBase).href,
      { headers, data },
    );
    expect(response.status(), await response.text()).toBe(status);

    return response.json();
  };

  const photo = async () => {
    const response = await organizer.request.post(
      new URL("admin/catalog-media", apiBase).href,
      {
        headers,
        multipart: {
          file: {
            name: "wedding.jpg",
            mimeType: "image/jpeg",
            buffer: await readFile(
              new URL("../../public/images/wedding.jpg", import.meta.url),
            ),
          },
        },
      },
    );
    expect(response.status(), await response.text()).toBe(201);
    const { id } = await response.json();

    return { thumbnailMediaId: id, galleryMediaIds: [id] };
  };

  try {
    const serviceData = {
      name: `Latest service ${suffix}`,
      description: "Latest version test.",
      pricingMode: "base_excess",
      basePriceMinor: 100000,
      includedPax: 50,
      extraPaxRateMinor: 10000,
    };
    const first = await send(
      "post",
      "services",
      { ...serviceData, ...(await photo()) },
      201,
    );

    const packageData = (serviceVersionId: string, amountMinor: number) => ({
      name: `Latest package ${suffix}`,
      description: "Latest version test.",
      maxGuests: 50,
      price: { kind: "fixed", currency: "PHP", amountMinor },
      contents: { inclusions: [], exclusions: [] },
      services: [
        {
          serviceId: first.id,
          serviceVersionId,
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
    });

    const pkg = await send(
      "post",
      "packages",
      {
        ...packageData(first.serviceVersionId, 1000000),
        ...(await photo()),
      },
      201,
    );

    const api = await signIn(page, 5);
    await page.goto(`/o/luntian-studio-events/packages/${pkg.slug}`);
    const inquire = page.getByRole("button", {
      name: "Inquire about this package",
      exact: true,
    });
    await expect(
      inquire.locator("xpath=ancestor::astro-island"),
    ).not.toHaveAttribute("ssr", "");
    await inquire.click();
    await enterDetails(page);
    await page.getByRole("button", { name: "Continue" }).click();
    await scheduleDay(page, "In a week");
    await page.getByRole("button", { name: "Continue" }).click();
    await quantity(page, "Expected guests", "50");
    await page.getByLabel(`Additional guests for ${first.name}`).fill("10");
    await expect(page.locator(".wizard-estimate")).toContainText("₱11,000");
    await page.getByRole("button", { name: "Review request" }).click();
    const { booking } = await submitInquiry(page, api);

    const second = await send(
      "put",
      `services/${first.id}`,
      {
        ...serviceData,
        extraPaxRateMinor: 12000,
        expectedUpdatedAt: first.updatedAt,
        confirmedPackageIds: [pkg.id],
      },
      200,
    );
    const repriced = await send(
      "put",
      `packages/${pkg.id}`,
      {
        ...packageData(second.serviceVersionId, 1200000),
        expectedUpdatedAt: pkg.updatedAt,
      },
      200,
    );

    const bookedDay = async () => {
      const response = await page.request.get(
        new URL(`booking-requests/${booking.id}`, api).href,
      );
      expect(response.ok()).toBe(true);

      return (await response.json()).bookingRequest.eventDays[0];
    };

    const before = await bookedDay();
    expect(before.packageVersionId).toBe(booking.eventDays[0].packageVersionId);
    expect(before.services[0].extraPaxRateMinor).toBe(10000);

    await organizer.goto(
      `/app/organizers/${organizerId}/bookings/${booking.id}`,
    );
    await organizer
      .getByRole("button", { name: "Planning", exact: true })
      .first()
      .click();
    const details = organizer.getByRole("dialog", { name: "Event details" });
    await expect(details).toContainText("Extra guests: ₱100 per guest");
    await details.getByRole("button", { name: "Edit", exact: true }).click();

    const saved = organizer.waitForResponse((response) =>
      new URL(response.url()).pathname.endsWith("/use-latest-version"),
    );

    await details
      .getByRole("button", { name: `Use latest version of ${pkg.name}` })
      .click();
    expect((await saved).status()).toBe(200);
    await expect(details).toContainText("Extra guests: ₱120 per guest");

    const after = await bookedDay();
    expect(after.packageVersionId).not.toBe(before.packageVersionId);
    expect(after.services).toEqual([
      expect.objectContaining({
        serviceId: first.id,
        included: true,
        requestedPax: 60,
        // The package version decides the terms of an included service.
        extraPaxRateMinor: 12000,
      }),
    ]);

    // A version without the booked extra guests is refused and changes nothing.
    const strict = packageData(second.serviceVersionId, 1300000);
    await send(
      "put",
      `packages/${pkg.id}`,
      {
        ...strict,
        services: [
          {
            ...strict.services[0],
            useStandaloneConfig: false,
            pricingMode: "base_excess",
            basePriceMinor: 0,
            includedPax: 50,
          },
        ],
        expectedUpdatedAt: repriced.updatedAt,
      },
      200,
    );
    await organizer.reload();
    await organizer
      .getByRole("button", { name: "Planning", exact: true })
      .first()
      .click();
    await details.getByRole("button", { name: "Edit", exact: true }).click();
    const latest = details.getByRole("button", {
      name: `Use latest version of ${pkg.name}`,
    });

    for (const attempt of ["first", "retry"]) {
      const refused = organizer.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith("/use-latest-version"),
      );

      await latest.click();
      expect((await refused).status(), attempt).toBe(409);
      await expect(
        details.getByRole("tabpanel", { name: "Planning" }).getByRole("alert"),
      ).toHaveText(`${first.name}: Extra guests are not available.`);
      await expect(latest).toBeEnabled();
      // Only the newest published version differs. The pin and requests stay.
      expect(await bookedDay(), attempt).toEqual({
        ...after,
        latestPackageVersionId: expect.any(String),
      });
    }
  } finally {
    await context.close();
  }
});
