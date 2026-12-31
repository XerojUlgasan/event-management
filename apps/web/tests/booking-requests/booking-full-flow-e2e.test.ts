import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { bookingRequestSchema } from "@event-management/contracts/booking-requests";
import type { OrganizerCatalogItem } from "@event-management/contracts/organizer-catalog";
import { bookingQuotationSchema } from "@event-management/contracts/quotations";
import {
  expect,
  test,
  type APIResponse,
  type Locator,
  type Page,
  type Response,
} from "@playwright/test";
import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

const slug = "dapithapon-coastal-events";
const venueChangeMessage =
  "The organizer will review the price for your venue change.";
const packageEstimate = "₱163,750";

const dayEstimates = ["₱164,750", "₱207,750"] as const;

const grandEstimate = "₱372,500";

async function read<T>(response: APIResponse | Response): Promise<T> {
  expect(response.ok(), await response.text()).toBe(true);

  return response.json() as Promise<T>;
}

function postResponse(page: Page, pathname: RegExp) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      pathname.test(new URL(response.url()).pathname),
  );
}

async function login(page: Page, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const posted = postResponse(page, /\/v1\/auth\/login$/);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const response = await posted;
  expect(response.ok()).toBe(true);

  const api = new URL("/v1/", response.url());
  const profile = await read<{
    id: string;
    role: string;
    organizerMemberships: { id: string; slug: string; role: string }[];
  }>(await page.request.get(new URL("me", api).href));

  return { api, profile };
}

/** A package row that follows the pinned service, or owns the given terms. */
function packageService(
  service: { id: string; serviceVersionId?: string },
  sortOrder: number,
  own?: Record<string, string | number | boolean>,
) {
  return {
    serviceId: service.id,
    serviceVersionId: service.serviceVersionId,
    useStandaloneConfig: !own,
    pricingMode: null,
    rateUnit: null,
    basePriceMinor: null,
    includedPax: null,
    includedMinutes: null,
    allowExtraGuests: false,
    extraPaxRateMinor: null,
    allowExtraHours: false,
    extraHourRateMinor: null,
    sortOrder,
    ...own,
  };
}

const ownBoothTerms = {
  pricingMode: "base_excess",
  basePriceMinor: 400_000,
  includedPax: 50,
  includedMinutes: 180,
  allowExtraGuests: true,
  extraPaxRateMinor: 5_000,
  allowExtraHours: true,
  extraHourRateMinor: 120_000,
};

const ownRateOnlyTerms = {
  pricingMode: "rate",
  rateUnit: "pax",
  basePriceMinor: 30_000,
  includedPax: 50,
  allowExtraGuests: true,
};

async function createCatalog(
  page: Page,
  api: URL,
  issueExample = false,
  rateOnly = false,
) {
  const headers = { "X-Organizer-Slug": slug };
  const { items } = await read<{ items: OrganizerCatalogItem[] }>(
    await page.request.get(new URL(`organizers/${slug}/catalog`, api).href),
  );

  const includedVenue = items.find(
    (item) => item.slug === "dapithapon-beach-house",
  );

  if (!includedVenue) throw new Error("Missing the seeded package venue");

  const suffix = randomUUID().slice(0, 8);
  const photo = await readFile(
    new URL("../../public/images/wedding.jpg", import.meta.url),
  );

  async function create(path: string, fields: Record<string, unknown>) {
    const media = await read<{ id: string }>(
      await page.request.post(new URL("admin/catalog-media", api).href, {
        headers,
        multipart: {
          file: { name: "wedding.jpg", mimeType: "image/jpeg", buffer: photo },
        },
      }),
    );

    return read<{ id: string; name: string; slug: string }>(
      await page.request.post(new URL(path, api).href, {
        headers,
        data: {
          ...fields,
          thumbnailMediaId: media.id,
          galleryMediaIds: [media.id],
        },
      }),
    );
  }

  const separateVenue = await create("admin/venues", {
    name: `Terrace ${suffix}`,
    description: "Separate venue for the full booking flow.",
    location: "San Juan",
    locationPin: { latitude: 14.6019, longitude: 121.0355 },
    locationConfirmed: true,
    maxGuests: 120,
    fixedPricePesos: 40_000,
    includedMinutes: 300,
    overtimeRateMinor: 200_000,
    published: true,
  });
  const booth = await create("admin/organizer-catalog/services", {
    name: `Photo booth ${suffix}`,
    description: "Included photo booth for the full booking flow.",
    pricingMode: rateOnly ? "rate" : "base_excess",
    ...(rateOnly ? { rateUnit: "pax" } : {}),
    basePriceMinor: rateOnly ? 30_000 : issueExample ? 400_000 : 100_000,
    ...(!rateOnly ? { includedPax: issueExample ? 30 : 50 } : {}),
    ...(issueExample && !rateOnly
      ? { includedMinutes: 120, extraHourRateMinor: 150_000 }
      : {}),
    ...(!rateOnly ? { extraPaxRateMinor: issueExample ? 5_000 : 10_000 } : {}),
  });
  const catering = issueExample
    ? await create("admin/organizer-catalog/services", {
        name: `Catering ${suffix}`,
        description: "Catering for the issue example.",
        pricingMode: "base_excess",
        basePriceMinor: 2_500_000,
        includedPax: 50,
        extraPaxRateMinor: 50_000,
      })
    : null;
  const reception = await create("admin/organizer-catalog/packages", {
    name: `Reception ${suffix}`,
    description: "Five-hour wedding package for the full booking flow.",
    maxGuests: 50,
    durationMinutes: 300,
    venueId: includedVenue.id,
    price: { kind: "fixed", currency: "PHP", amountMinor: 14_800_000 },
    contents: { inclusions: [], exclusions: [] },
    services: [
      packageService(
        booth,
        0,
        rateOnly ? ownRateOnlyTerms : issueExample ? ownBoothTerms : undefined,
      ),
      ...(catering ? [packageService(catering, 1)] : []),
    ],
    addons: [
      { id: "guest", label: "Extra guest", unit: "guest", priceMinor: 65_000 },
      { id: "hour", label: "Extra hour", unit: "hour", priceMinor: 300_000 },
    ],
  });

  return { reception, includedVenue, separateVenue, booth, catering };
}

function roomProject(baseURL: string) {
  const checkout = fileURLToPath(new URL("../../../../", import.meta.url));
  const inventory = JSON.parse(
    execFileSync(process.execPath, ["scripts/room.mjs", "inventory"], {
      cwd: checkout,
      encoding: "utf8",
    }),
  ) as {
    rooms: { state: string; web: string; path: string; project: string }[];
  };

  const room = inventory.rooms.find(
    ({ state, web, path, project }) =>
      state === "ready" &&
      new URL(web).origin === new URL(baseURL).origin &&
      path === checkout.replace(/\/$/, "") &&
      /^room-[a-z0-9-]+$/.test(project),
  );

  if (!room) throw new Error("Run against a ready room serving this checkout");

  return room.project;
}

function persistedDays(project: string, bookingId: string) {
  const result = execFileSync(
    "docker",
    [
      "exec",
      "-i",
      `supabase_db_${project}`,
      "psql",
      "-XqAt",
      "--username=postgres",
      "--dbname=postgres",
      "--set=ON_ERROR_STOP=1",
      `--set=bookingId=${bookingId}`,
    ],
    {
      encoding: "utf8",
      input: `
BEGIN READ ONLY;
SELECT jsonb_agg(to_jsonb(day) ORDER BY day.date)
FROM (
  SELECT d.event_date AS date, d.guest_count AS "guestCount",
         p.addon_quantities AS "packageAddons", v.venue_id AS "venueId",
         COALESCE(v.excess_minutes, 0) AS "venueExcessMinutes",
         to_char(d.starts_at AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI') AS "startsAt",
         to_char(d.ends_at AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI') AS "endsAt"
  FROM event_days d
  JOIN event_days_package p ON p.event_day_id = d.id
  LEFT JOIN event_days_venue v ON v.event_day_id = d.id
  WHERE d.booking_request_id = :'bookingId'::uuid
) day;
COMMIT;
`,
    },
  );

  return JSON.parse(result) as unknown;
}

async function setQuantity(scope: Locator, name: string, value: string) {
  const input = scope.getByRole("spinbutton", { name, exact: true });
  await input.fill(value);
  await input.press("Tab");
}

function amount(scope: Locator) {
  return scope.getByText(/^₱[\d,]+$/, { exact: true });
}

async function expectLine(
  scope: Locator,
  selector: string,
  name: string,
  price: string,
) {
  const line = scope.locator(selector).filter({ hasText: name });

  await expect(line.getByText(price, { exact: true })).toBeVisible();
}

function toMinor(price: string) {
  return Number(price.replace(/[^\d]/g, "")) * 100;
}

test("customer estimate, Planning and first quotation agree for both venue choices", async ({
  page: customer,
  browser,
  baseURL,
}, info) => {
  test.setTimeout(120_000);

  if (!baseURL) throw new Error("A local booking room is required");

  const project = roomProject(baseURL);
  const adminContext = await browser.newContext({ baseURL });
  const admin = await adminContext.newPage();

  try {
    await admin.goto("/login");
    const organizerSession = await login(
      admin,
      fixtures.organizerAdminEmails.dapithapon,
    );

    const organizer = organizerSession.profile.organizerMemberships.find(
      (membership) => membership.slug === slug,
    );

    expect(organizer?.role).toBe("admin");

    const { reception, includedVenue, separateVenue, booth } =
      await createCatalog(admin, organizerSession.api);
    const packagePath = `/o/${slug}/packages/${reception.slug}`;
    await info.attach("catalog-fixture", {
      body: JSON.stringify({
        packagePath,
        venue: separateVenue.name,
        booth: booth.name,
      }),
      contentType: "application/json",
    });
    const details = customer.getByRole("dialog", {
      name: "Tell us about your event",
    });
    const wizard = customer.locator("dialog.booking-wizard");

    const button = (name: string) =>
      wizard.getByRole("button", { name, exact: true });

    await test.step("Package calculator and estimate hand-off", async () => {
      await customer.goto(packagePath);
      const aside = customer.locator(".catalog-detail-aside");
      const apply = aside.getByRole("button", {
        name: "Inquire with this estimate",
        exact: true,
      });
      await expect(
        apply.locator("xpath=ancestor::astro-island"),
      ).not.toHaveAttribute("ssr", "");
      await setQuantity(aside, "Extra guest", "15");
      await setQuantity(aside, "Extra hour", "2");
      await expect(
        aside.getByText(packageEstimate, { exact: true }),
      ).toBeVisible();
      await apply.click();
      await expect(details.locator(".wizard-kept-estimate")).toContainText(
        "65 guests",
      );

      await details.getByRole("radio", { name: "Wedding" }).check();
      await details.getByLabel("Contact name").fill("Booking Full Flow");
      await details.getByLabel("Phone number").fill("09171234567");
      await button("Continue").click();
      await button("Continue").click();
      await wizard.getByRole("button", { name: /^Start date:/ }).click();
      await wizard
        .getByRole("button", { name: "Tomorrow", exact: true })
        .click();
      await wizard.getByLabel("Start time", { exact: true }).fill("14:00");
      await expect(wizard.getByText(/Ends at 9:00 PM/)).toBeVisible();
      await button("Done").click();
      await button("Continue").click();
      await expect(
        wizard.getByRole("spinbutton", {
          name: "Additional guests",
          exact: true,
        }),
      ).toHaveValue("15");
      await expect(
        wizard.getByRole("spinbutton", {
          name: "Additional hours",
          exact: true,
        }),
      ).toHaveValue("2");
      await expect(wizard.getByText("65 guests total")).toBeVisible();
      await expect(wizard.getByText(/7 hours total/)).toBeVisible();
      await expect(wizard.locator(".wizard-estimate")).toContainText(
        packageEstimate,
      );
    });

    const review = customer.getByRole("dialog", {
      name: "Review your booking request",
    });
    const reviewDays = review
      .getByRole("region", { name: "Booking estimate" })
      .getByRole("article");
    const packageLines = [
      [reception.name, "₱148,000"],
      ["Additional guests", "₱9,750"],
      ["Additional hours", "₱6,000"],
    ] as const;
    const separateLines = [
      [separateVenue.name, "₱40,000"],
      ["Venue overtime", "₱4,000"],
    ] as const;
    const boothExtras = `${booth.name}: additional guests`;

    const reviewed =
      await test.step("Choose and review both event days", async () => {
        await setQuantity(wizard, `Additional guests for ${booth.name}`, "10");
        await expect(wizard.locator(".wizard-estimate")).toContainText(
          dayEstimates[0],
        );

        await wizard
          .getByRole("navigation", { name: "Booking progress" })
          .getByRole("button", { name: /Event days/ })
          .click();
        await button("Add one event day").click();
        await button("Continue").click();
        await wizard.getByRole("button", { name: /^Start date:/ }).click();
        await wizard
          .getByRole("button", { name: "In a week", exact: true })
          .click();
        await wizard.getByLabel("Start time", { exact: true }).fill("14:00");
        await expect(wizard.getByText(/Ends at 9:00 PM/)).toBeVisible();
        await button("Done").click();
        await button("Continue").click();
        await wizard.getByLabel("Apply to all event days").uncheck();
        await wizard.getByRole("button", { name: /^Day 2/ }).click();
        await setQuantity(wizard, `Additional guests for ${booth.name}`, "0");
        await button("Change venue").click();
        await wizard
          .getByRole("radio", { name: /^Choose my own venue/ })
          .check();
        await wizard
          .getByRole("radio", { name: new RegExp(separateVenue.name) })
          .click();
        await expect(
          wizard.getByRole("spinbutton", {
            name: "Hours at this venue",
            exact: true,
          }),
        ).toHaveValue("7");
        await expect(wizard.getByText(venueChangeMessage)).toBeVisible();
        await button("Review request").click();

        await expect(reviewDays).toHaveCount(2);

        for (const [index, estimate] of dayEstimates.entries()) {
          const day = reviewDays.nth(index);
          await expect(day.getByText(/2:00 PM.*9:00 PM/)).toBeVisible();
          await expect(
            day.getByText("65 guests", { exact: true }),
          ).toBeVisible();
          await expect(day.locator(".wizard-day-estimate")).toContainText(
            estimate,
          );

          const charges = [
            [booth.name, "Included"],
            ...packageLines.map(
              ([label, price], position) =>
                [label + ["", " × 15", " × 2"][position], price] as const,
            ),
            ...(index === 0
              ? ([
                  [includedVenue.name, "Included"],
                  ["Extra guests × 10", "₱1,000"],
                ] as const)
              : ([
                  [separateLines[0][0], separateLines[0][1]],
                  ["Venue overtime × 2", "₱4,000"],
                ] as const)),
          ];

          for (const [label, price] of charges) {
            // Base package and venue rows include a duration note alongside the name.
            await expectLine(day, ".wizard-price-line", label, price);
          }
        }

        await expect(
          reviewDays.nth(0).getByText(venueChangeMessage),
        ).toHaveCount(0);
        await expect(
          reviewDays.nth(1).getByText(venueChangeMessage),
        ).toBeVisible();
        await expect(
          reviewDays.nth(1).getByText("Extra guests ×", { exact: false }),
        ).toHaveCount(0);

        const dayAmounts = await reviewDays
          .locator(".wizard-day-estimate strong:last-child")
          .allTextContents();
        const total = amount(review.locator(".wizard-grand-estimate"));
        await expect(total).toHaveText(grandEstimate);

        return { dayAmounts, total: await total.innerText() };
      });

    const { api, booking } =
      await test.step("Sign in, submit, and read back the event days", async () => {
        const beforeSignIn = await reviewDays.allTextContents();
        await button("Sign in to continue").click();
        const { api, profile } = await login(
          customer,
          fixtures.customerEmails[0]!,
        );
        expect(profile.role).toBe("customer");
        await expect(reviewDays).toHaveText(beforeSignIn);
        await expect(review.locator(".wizard-grand-estimate")).toContainText(
          reviewed.total,
        );

        const posted = postResponse(
          customer,
          /\/organizers\/[^/]+\/inquiries$/,
        );
        await button("Submit Booking Request").click();
        const receipt = await read<{ inquiryId: string }>(await posted);
        await expect(
          customer.getByRole("dialog", { name: "Inquiry sent" }),
        ).toBeVisible();
        const saved = await read<{ bookingRequest: unknown }>(
          await customer.request.get(
            new URL(`booking-requests/${receipt.inquiryId}`, api).href,
          ),
        );
        const booking = bookingRequestSchema.parse(saved.bookingRequest);
        expect(booking.customerId).toBe(profile.id);
        expect(booking.eventDays).toHaveLength(2);

        const expectedDays = booking.eventDays.map(({ date }, index) => ({
          date,
          guestCount: 65,
          packageAddons: [{ addonId: "hour", quantity: 2 }],
          venueId: index === 0 ? null : separateVenue.id,
          venueExcessMinutes: index === 0 ? 0 : 120,
          startsAt: `${date} 14:00`,
          endsAt: `${date} 21:00`,
        }));

        expect(persistedDays(project, booking.id)).toEqual(expectedDays);

        return { api, booking };
      });

    const organizerPath = `/app/organizers/${organizer!.id}/messages?inquiry=${booking.id}`;
    await info.attach("organizer-path", {
      body: organizerPath,
      contentType: "text/plain",
    });
    const planning = admin.getByRole("tabpanel", { name: "Planning" });
    await test.step("Organizer Planning shows both venue choices and their extras", async () => {
      await admin.goto(organizerPath);
      await admin
        .getByRole("button", { name: "Event details", exact: true })
        .click();
      const chat = admin
        .getByRole("dialog", { name: "Event details" })
        .getByRole("complementary", { name: "Chat" });
      await expect(chat.getByRole("log")).toBeVisible();
      const draft = chat.getByRole("textbox", { name: "Reply" });
      await draft.fill("Checking event details");
      await admin.getByRole("tab", { name: "Planning", exact: true }).click();
      await expect(draft).toHaveValue("Checking event details");
      await draft.clear();

      for (const [index, eventDay] of booking.eventDays.entries()) {
        await planning
          .getByRole("button", { name: /Needs decision$/ })
          .first()
          .click();
        const day = planning.getByRole("region", {
          name: "Selected event day",
        });
        await expect(day).toHaveAttribute("data-planning-day", eventDay.id);
        await expect(
          day.getByText("65 guests (50 included + 15 additional)"),
        ).toBeVisible();
        await expect(day.getByText("2:00 PM", { exact: true })).toBeVisible();
        await expect(day.getByText("9:00 PM", { exact: true })).toBeVisible();
        await expect(day.getByText(/· 7 hr$/)).toBeVisible();
        await expect(
          day.getByText("5 hr included + 2 hr additional"),
        ).toBeVisible();
        await expect(day.getByText("Extra hour × 2")).toBeVisible();

        if (index === 0) {
          await expect(
            day.getByText(includedVenue.name, { exact: true }),
          ).toBeVisible();
          await expect(
            day.getByText("Included in package", { exact: true }),
          ).toBeVisible();
          await expect(
            day.getByText("60 guests (50 included + 10 additional)"),
          ).toBeVisible();
        } else {
          await expect(
            day.getByText(separateVenue.name, { exact: true }),
          ).toBeVisible();
          await expect(
            day.getByText("Chosen separately", { exact: true }),
          ).toBeVisible();
          await expect(
            day.getByText("7 hr total (5 hr included + 2 hr overtime)"),
          ).toBeVisible();
          await expect(
            day.getByText("50 guests (50 included + 0 additional)"),
          ).toBeVisible();
        }

        const decision = postResponse(admin, /\/workflow$/);
        await day
          .getByRole("button", { name: "Confirm day", exact: true })
          .click();
        await read(await decision);
        await expect(
          planning.getByRole("button", { name: /· Confirmed$/ }),
        ).toHaveCount(index + 1);
      }
    });

    async function expectQuoteLines(scope: Locator, index: number) {
      const charges = [
        ...packageLines,
        ...(index === 0 ? ([[boothExtras, "₱1,000"]] as const) : separateLines),
      ];

      for (const [label, price] of charges) {
        await expectLine(scope, ".bq-line", label, price);
      }

      await expect(
        scope.getByText(index === 0 ? "Venue overtime" : boothExtras, {
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(scope.getByText("15 × ₱650", { exact: true })).toBeVisible();
      await expect(
        scope.getByText("2 hr × ₱3,000", { exact: true }),
      ).toBeVisible();
      await expect(
        scope.getByText(index === 0 ? "10 × ₱100" : "2 hr × ₱2,000", {
          exact: true,
        }),
      ).toBeVisible();
    }

    const sent =
      await test.step("First quotation matches the two reviewed prices and total", async () => {
        await admin.getByRole("tab", { name: "Quotes", exact: true }).click();
        await admin
          .getByRole("button", { name: "Prepare quotation", exact: true })
          .click();
        const editor = admin.getByRole("region", {
          name: "Booking quotation editor",
        });

        for (const [index, price] of reviewed.dayAmounts.entries()) {
          await editor
            .getByRole("button", { name: new RegExp(`^Day ${index + 1}\\b`) })
            .click();
          await expectQuoteLines(editor, index);
          await expect(
            editor.getByText(`Day ${index + 1} subtotal`, { exact: false }),
          ).toContainText(price);
        }

        await expect(
          editor.getByText(reviewed.total, { exact: true }).first(),
        ).toBeVisible();
        const delivery = postResponse(admin, /\/quotations\/send$/);
        await editor
          .getByRole("button", { name: "Send quotation", exact: true })
          .click();
        const sent = bookingQuotationSchema.parse(
          (await read<{ quotation: unknown }>(await delivery)).quotation,
        );
        expect(sent.version).toBe(1);
        expect(sent.days.map((day) => day.eventDayId)).toEqual(
          booking.eventDays.map((day) => day.id),
        );
        expect(sent.days.map((day) => day.totalAmountMinor)).toEqual(
          reviewed.dayAmounts.map(toMinor),
        );
        expect(sent.totalAmountMinor).toBe(toMinor(reviewed.total));

        return sent;
      });

    const { conversations } = await read<{
      conversations: { id: string; bookingRequestId: string }[];
    }>(
      await customer.request.get(
        new URL(`messages/conversations?bookingRequestId=${booking.id}`, api)
          .href,
      ),
    );

    const conversation = conversations.find(
      (item) => item.bookingRequestId === booking.id,
    );

    if (!conversation)
      throw new Error("Missing the customer's booking conversation");

    const quotePath = `/app/messages?conversation=${conversation.id}&quotation=${sent.id}`;
    const bookingPath = `/app/events?bookingRequest=${booking.id}`;
    await info.attach("booking-pages", {
      body: JSON.stringify({
        packagePath,
        organizerPath,
        quotePath,
        bookingPath,
      }),
      contentType: "application/json",
    });

    await test.step("Customer sees the sent quotation and both days' booking extras", async () => {
      await customer.goto(quotePath);
      const quote = customer.getByRole("dialog", {
        name: "Quotation",
        exact: true,
      });
      await expect(
        quote.getByText(reviewed.total, { exact: true }),
      ).toBeVisible();

      for (const [index, price] of reviewed.dayAmounts.entries()) {
        const day = quote.locator("details.bq-day").nth(index);
        const summary = day.locator("summary");
        await expect(summary).toContainText(price);

        if (index > 0) await summary.click();

        await expectQuoteLines(day, index);
      }

      await customer.goto(bookingPath);
      const bookingDetails = customer.locator("dialog.booking-details-dialog");
      const daySelector = bookingDetails.getByLabel("Event day", {
        exact: true,
      });
      const overview = bookingDetails.locator(".booking-overview-services");
      const facts = bookingDetails.locator(".booking-overview-facts");

      for (const [index, day] of booking.eventDays.entries()) {
        await daySelector.selectOption(day.id);
        await expect(
          facts.getByText("65 (50 included + 15 additional)"),
        ).toBeVisible();
        await expect(overview.getByText("Extra hour × 2")).toBeVisible();

        if (index === 0) {
          await expect(
            facts.getByText(`${includedVenue.name} · included in package`),
          ).toBeVisible();
          await expect(
            overview.getByText(`${booth.name} · 60 pax`, { exact: false }),
          ).toBeVisible();
        } else {
          await expect(
            facts.getByText(
              `${separateVenue.name} · 5 hr included + 2 hr overtime`,
            ),
          ).toBeVisible();
          await expect(
            overview.getByText(booth.name, { exact: false }),
          ).toBeVisible();
        }
      }
    });
  } finally {
    await adminContext.close();
  }
});

test("package service terms carry through estimate and first quotation", async ({
  page: customer,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);

  if (!baseURL) throw new Error("A local booking room is required");

  roomProject(baseURL);
  const adminContext = await browser.newContext({ baseURL });
  const admin = await adminContext.newPage();

  try {
    await admin.goto("/login");
    const session = await login(
      admin,
      fixtures.organizerAdminEmails.dapithapon,
    );

    const organizer = session.profile.organizerMemberships.find(
      (membership) => membership.slug === slug,
    );

    if (!organizer) throw new Error("Organizer membership is missing");

    const { reception, booth, catering, includedVenue } = await createCatalog(
      admin,
      session.api,
      true,
    );

    if (!catering) throw new Error("Catering fixture is missing");

    await customer.goto(`/o/${slug}/packages/${reception.slug}`);
    const boothCard = customer
      .locator(".ui-listing-card")
      .filter({ hasText: booth.name });
    await expect(boothCard.locator("del")).toContainText([
      "₱4,000",
      "30 guests",
      "2 hours",
      "₱1,500",
    ]);
    await expect(boothCard).toContainText("Included");
    await expect(boothCard).toContainText("50 guests");
    await expect(boothCard).toContainText("3 hours");
    await expect(boothCard).toContainText("₱1,200");
    const aside = customer.locator(".catalog-detail-aside");
    const apply = aside.getByRole("button", {
      name: "Inquire with this estimate",
    });
    await expect(
      apply.locator("xpath=ancestor::astro-island"),
    ).not.toHaveAttribute("ssr", "");
    await setQuantity(aside, "Extra guest", "15");
    await apply.click();
    const wizard = customer.locator("dialog.booking-wizard");
    const details = customer.getByRole("dialog", {
      name: "Tell us about your event",
    });

    const button = (name: string) =>
      wizard.getByRole("button", { name, exact: true });

    await details.getByRole("radio", { name: "Wedding" }).check();
    await details.getByLabel("Contact name").fill("Package Terms Customer");
    await details.getByLabel("Phone number").fill("09171234567");
    await button("Continue").click();
    await button("Continue").click();
    await wizard.getByRole("button", { name: /^Start date:/ }).click();
    await wizard.getByRole("button", { name: "Tomorrow", exact: true }).click();
    await wizard.getByLabel("Start time", { exact: true }).fill("14:00");
    await button("Done").click();
    await button("Continue").click();
    await setQuantity(wizard, `Additional guests for ${booth.name}`, "10");
    await setQuantity(wizard, `Additional hours for ${booth.name}`, "1");
    await expect(
      wizard.getByText(
        new RegExp(`${catering.name} covers 50 of your 65 guests`),
      ),
    ).toBeVisible();
    await expect(wizard.locator(".wizard-estimate")).toContainText("₱159,450");
    await wizard.getByRole("button", { name: "Add 15 more" }).click();
    await expect(wizard.locator(".wizard-estimate")).toContainText("₱166,950");
    await setQuantity(wizard, `Additional guests for ${catering.name}`, "0");
    await button("Review request").click();
    const review = customer.getByRole("dialog", {
      name: "Review your booking request",
    });
    await expect(review).toContainText("₱159,450");
    await button("Sign in to continue").click();
    const buyer = await login(customer, fixtures.customerEmails[5]!);
    expect(buyer.profile.role).toBe("customer");
    const posted = postResponse(customer, /\/organizers\/[^/]+\/inquiries$/);
    await button("Submit Booking Request").click();
    const postedResponse = await posted;
    const submitted = postedResponse.request().postDataJSON();
    const receipt = await read<{ inquiryId: string }>(postedResponse);
    await expect(
      customer.getByRole("dialog", { name: "Inquiry sent" }),
    ).toBeVisible();
    await admin.goto(
      `/app/organizers/${organizer.id}/messages?inquiry=${receipt.inquiryId}`,
    );
    await admin
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await admin.getByRole("tab", { name: "Planning", exact: true }).click();
    const planning = admin.getByRole("tabpanel", { name: "Planning" });
    await planning
      .getByRole("button", { name: /Needs decision$/ })
      .first()
      .click();
    const day = planning.getByRole("region", { name: "Selected event day" });
    await expect(day).toContainText("50 included");
    await expect(day).toContainText("₱1,200");
    const decision = postResponse(admin, /\/workflow$/);
    await day.getByRole("button", { name: "Confirm day", exact: true }).click();
    await read(await decision);
    await admin.getByRole("tab", { name: "Quotes", exact: true }).click();
    await admin
      .getByRole("button", { name: "Prepare quotation", exact: true })
      .click();
    const editor = admin.getByRole("region", {
      name: "Booking quotation editor",
    });
    await expect(
      editor.getByText("₱159,450", { exact: true }).first(),
    ).toBeVisible();
    const delivery = postResponse(admin, /\/quotations\/send$/);
    await editor
      .getByRole("button", { name: "Send quotation", exact: true })
      .click();
    const sent = bookingQuotationSchema.parse(
      (await read<{ quotation: unknown }>(await delivery)).quotation,
    );
    expect(sent.totalAmountMinor).toBe(15_945_000);

    const headers = { "X-Organizer-Slug": slug };
    const packageUrl = new URL(
      `admin/organizer-catalog/packages/${reception.id}`,
      session.api,
    ).href;
    const current = await read<{ updatedAt: string }>(
      await admin.request.get(packageUrl, { headers }),
    );
    await read(
      await admin.request.put(packageUrl, {
        headers,
        data: {
          name: reception.name,
          description: "Five-hour wedding package for the full booking flow.",
          maxGuests: 50,
          durationMinutes: 300,
          venueId: includedVenue.id,
          price: { kind: "fixed", currency: "PHP", amountMinor: 14_800_000 },
          contents: { inclusions: [], exclusions: [] },
          addons: [
            {
              id: "guest",
              label: "Extra guest",
              unit: "guest",
              priceMinor: 65_000,
            },
            {
              id: "hour",
              label: "Extra hour",
              unit: "hour",
              priceMinor: 300_000,
            },
          ],
          services: [
            packageService(booth, 0, {
              ...ownBoothTerms,
              extraHourRateMinor: 180_000,
            }),
            packageService(catering, 1, {
              pricingMode: "base_excess",
              basePriceMinor: 2_500_000,
              includedPax: 50,
            }),
          ],
          expectedUpdatedAt: current.updatedAt,
        },
      }),
    );
    const history = await read<{ quotations: unknown[] }>(
      await customer.request.get(
        new URL(`booking-requests/${receipt.inquiryId}/quotations`, buyer.api)
          .href,
      ),
    );

    const stored = history.quotations
      .map((quote) => bookingQuotationSchema.parse(quote))
      .find((quote) => quote.id === sent.id);

    expect(stored?.days).toEqual(sent.days);
    expect(stored?.totalAmountMinor).toBe(15_945_000);

    const rejected = await customer.request.post(
      new URL(`organizers/${organizer.id}/inquiries`, buyer.api).href,
      {
        data: {
          ...submitted,
          submissionKey: randomUUID(),
          requestedDays: submitted.requestedDays.map(
            (day: { services?: { serviceId: string }[] }) => ({
              ...day,
              services: [
                ...(day.services ?? []).filter(
                  (entry) => entry.serviceId !== catering.id,
                ),
                { serviceId: catering.id, requestedPax: 51 },
              ],
            }),
          ),
        },
      },
    );

    expect(rejected.status()).toBe(400);
    await customer.goto(`/o/${slug}/packages/${reception.slug}`);
    const reopen = customer
      .locator(".catalog-detail-aside")
      .getByRole("button", { name: "Inquire with this estimate" });
    await expect(
      reopen.locator("xpath=ancestor::astro-island"),
    ).not.toHaveAttribute("ssr", "");
    await reopen.click();
    await details.getByRole("radio", { name: "Wedding" }).check();
    await details.getByLabel("Contact name").fill("Package Terms Customer");
    await details.getByLabel("Phone number").fill("09171234567");
    await button("Continue").click();
    await button("Continue").click();
    await wizard.getByRole("button", { name: /^Start date:/ }).click();
    await wizard.getByRole("button", { name: "Tomorrow", exact: true }).click();
    await wizard.getByLabel("Start time", { exact: true }).fill("14:00");
    await button("Done").click();
    await button("Continue").click();
    await expect(
      wizard.getByRole("spinbutton", {
        name: `Additional guests for ${catering.name}`,
      }),
    ).toHaveCount(0);
  } finally {
    await adminContext.close();
  }
});

test("package estimates keep their own service settings after the service changes", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);

  if (!baseURL) throw new Error("A local booking room is required");

  roomProject(baseURL);
  const adminContext = await browser.newContext({ baseURL });
  const admin = await adminContext.newPage();

  try {
    await admin.goto("/login");
    const session = await login(
      admin,
      fixtures.organizerAdminEmails.dapithapon,
    );

    const organizer = session.profile.organizerMemberships.find(
      (membership) => membership.slug === slug,
    );

    if (!organizer) throw new Error("Organizer membership is missing");

    const { reception, booth } = await createCatalog(admin, session.api, true);
    async function estimate(expected: string) {
      await page.goto(`/o/${slug}/packages/${reception.slug}`);
      const aside = page.locator(".catalog-detail-aside");
      const apply = aside.getByRole("button", {
        name: "Inquire with this estimate",
      });
      await expect(
        apply.locator("xpath=ancestor::astro-island"),
      ).not.toHaveAttribute("ssr", "");
      await setQuantity(aside, "Extra guest", "15");
      await apply.click();
      const wizard = page.locator("dialog.booking-wizard");

      const button = (name: string) =>
        wizard.getByRole("button", { name, exact: true });

      const details = page.getByRole("dialog", {
        name: "Tell us about your event",
      });
      await details.getByRole("radio", { name: "Wedding" }).check();
      await details.getByLabel("Contact name").fill("Rate Test Customer");
      await details.getByLabel("Phone number").fill("09171234567");
      await button("Continue").click();
      await button("Continue").click();

      if (await wizard.getByRole("button", { name: /^Start date:/ }).count()) {
        await wizard.getByRole("button", { name: /^Start date:/ }).click();
        await wizard
          .getByRole("button", { name: "Tomorrow", exact: true })
          .click();
        await wizard.getByLabel("Start time", { exact: true }).fill("14:00");
        await button("Done").click();
      }

      await button("Continue").click();
      await setQuantity(wizard, `Additional guests for ${booth.name}`, "10");
      await setQuantity(wizard, `Additional hours for ${booth.name}`, "1");
      await expect(wizard.locator(".wizard-estimate")).toContainText(expected);
    }
    await estimate("₱159,450");
    await admin.goto(`/app/organizers/${organizer.id}/catalog`);
    await admin
      .getByRole("group", { name: "Catalog categories" })
      .getByRole("button", { name: "Services" })
      .click();
    await admin.getByRole("button", { name: `Edit ${booth.name}` }).click();
    const editor = admin.getByRole("dialog", { name: "Service editor" });
    await editor.getByLabel("Excess rate per guest").fill("60");

    const updated = admin.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        new URL(response.url()).pathname.endsWith(
          `/organizer-catalog/services/${booth.id}`,
        ),
    );

    await editor.getByRole("button", { name: "Save changes" }).click();
    expect((await updated).status()).toBe(200);
    await expect(editor).toBeHidden();
    // No package follows this service, so it saves without an alert.
    await estimate("₱159,450");
  } finally {
    await adminContext.close();
  }
});

test("rate-only included service charges its rate for extra guests", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);

  if (!baseURL) throw new Error("A local booking room is required");

  roomProject(baseURL);
  const adminContext = await browser.newContext({ baseURL });

  try {
    const admin = await adminContext.newPage();
    await admin.goto("/login");
    const session = await login(
      admin,
      fixtures.organizerAdminEmails.dapithapon,
    );
    const { reception, booth } = await createCatalog(
      admin,
      session.api,
      true,
      true,
    );
    await page.goto(`/o/${slug}/packages/${reception.slug}`);
    const aside = page.locator(".catalog-detail-aside");
    const apply = aside.getByRole("button", {
      name: "Inquire with this estimate",
    });
    await expect(
      apply.locator("xpath=ancestor::astro-island"),
    ).not.toHaveAttribute("ssr", "");
    await setQuantity(aside, "Extra guest", "15");
    await apply.click();
    const wizard = page.locator("dialog.booking-wizard");

    const button = (name: string) =>
      wizard.getByRole("button", { name, exact: true });

    const details = page.getByRole("dialog", {
      name: "Tell us about your event",
    });
    await details.getByRole("radio", { name: "Wedding" }).check();
    await details.getByLabel("Contact name").fill("Rate Only Customer");
    await details.getByLabel("Phone number").fill("09171234567");
    await button("Continue").click();
    await button("Continue").click();
    await wizard.getByRole("button", { name: /^Start date:/ }).click();
    await wizard.getByRole("button", { name: "Tomorrow", exact: true }).click();
    await wizard.getByLabel("Start time", { exact: true }).fill("14:00");
    await button("Done").click();
    await button("Continue").click();
    await expect(wizard.locator(".wizard-estimate")).toContainText("₱157,750");
    await setQuantity(wizard, `Additional guests for ${booth.name}`, "10");
    await expect(wizard.locator(".wizard-estimate")).toContainText("₱160,750");
  } finally {
    await adminContext.close();
  }
});
