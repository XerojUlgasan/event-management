import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  expect,
  test,
  type APIResponse,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  bookingRequestSchema,
  type DayChangeRequest,
} from "@event-management/contracts/booking-requests";
import {
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { confirmationStateSchema } from "@event-management/contracts/inquiry-confirmation";
import { notificationPageSchema } from "@event-management/contracts/notifications";
import {
  bookingQuotationSchema,
  quotationPreparationSchema,
  quotationDraftSchema,
} from "@event-management/contracts/quotations";

import fixtures from "../../../../scripts/salikha-fixtures.json" with { type: "json" };

type Profile = {
  id: string;
  role: string;
  organizerMemberships: { id: string; slug: string; role: string }[];
};

async function read<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), `${response.status()} ${await response.text()}`).toBe(
    true,
  );

  return response.json() as Promise<T>;
}

/** Creates real room data; the caller owns the room and its eventual cleanup. */
async function prepareChangeBooking(
  customer: Page,
  organizer: Page,
  options: {
    venueId?: string;
    dailyBookingLimit?: number;
    confirm?: boolean;
  } = {},
) {
  const checkout = resolve(
    fileURLToPath(new URL("../../../../", import.meta.url)),
  );
  const inventory = JSON.parse(
    execFileSync(process.execPath, ["scripts/room.mjs", "inventory"], {
      cwd: checkout,
      encoding: "utf8",
    }),
  ) as {
    rooms: {
      state: string;
      web: string;
      api: string;
      path: string;
      project: string;
    }[];
  };
  const origin = new URL(customer.url()).origin;

  const room = inventory.rooms.find(
    (item) =>
      item.state === "ready" &&
      item.path === checkout &&
      new URL(item.web).origin === origin &&
      /^room-[a-z0-9-]+$/.test(item.project),
  );

  if (!room || new URL(organizer.url()).origin !== origin)
    throw new Error(
      "Both pages must use a ready local room serving this checkout",
    );

  const api = (path: string) => new URL(path, room.api + "/").href;

  const buyer = await read<Profile>(await customer.request.get(api("me")));
  const admin = await read<Profile>(await organizer.request.get(api("me")));
  expect(buyer.role).toBe("customer");

  const membership = admin.organizerMemberships.find(
    (item) => item.slug === "styled-by-amac" && item.role === "admin",
  );

  if (
    !membership ||
    membership.id !== "00000000-0000-4000-8000-000000000001" ||
    buyer.id === admin.id
  )
    throw new Error(
      "Separate fixture customer and AMAC organizer admin sessions are required",
    );

  const headers = { "X-Organizer-Id": membership.id };
  const catalogHeaders = { "X-Organizer-Slug": membership.slug };
  const suffix = randomUUID().slice(0, 8);
  const eventName = `Wedding reception ${suffix}`;
  const dates = ["2032-07-09", "2032-07-10"] as const;

  const image = await readFile(
    new URL("../../public/images/wedding.jpg", import.meta.url),
  );
  async function createVenue(name: string) {
    const media = await read<{ id: string }>(
      await organizer.request.post(api("admin/catalog-media"), {
        headers: catalogHeaders,
        multipart: {
          file: { name: "wedding.jpg", mimeType: "image/jpeg", buffer: image },
        },
      }),
    );

    return read<{ id: string }>(
      await organizer.request.post(api("admin/venues"), {
        headers: catalogHeaders,
        data: {
          name,
          description: "Day change fixture",
          location: "Davao",
          maxGuests: 100,
          fixedPricePesos: 15000,
          dailyBookingLimit: options.dailyBookingLimit,
          thumbnailMediaId: media.id,
          published: true,
        },
      }),
    );
  }

  const venue = options.venueId
    ? { id: options.venueId }
    : await createVenue(`Day change venue ${suffix}`);

  const created = await read<{ bookingRequest: unknown }>(
    await customer.request.post(api("booking-requests"), {
      data: {
        submissionKey: randomUUID(),
        eventType: eventName,
        contactName: "Isabel Rivera",
        phoneNumber: "09171234567",
        timeZone: "Asia/Manila",
        requestedDays: dates.map((date) => ({
          date,
          guestCount: 35,
          venueId: venue.id,
          services: [],
        })),
      },
    }),
  );

  const booking = bookingRequestSchema.parse(created.bookingRequest);
  expect(booking.customerId).toBe(buyer.id);
  expect(booking.organizerId).toBe(membership.id);
  expect(booking.eventDays.map((day) => day.date)).toEqual([...dates]);
  const path = `organizer-operations/inquiries/${booking.id}`;
  let workflow = await read<InquiryWorkflow>(
    await organizer.request.get(api(`${path}/workflow`), { headers }),
  );
  async function update(action: InquiryWorkflowAction) {
    workflow = await read<InquiryWorkflow>(
      await organizer.request.post(api(`${path}/workflow`), {
        headers,
        data: {
          requestId: randomUUID(),
          expectedRevision: workflow.revision,
          expectedBookingRevision: workflow.bookingRevision,
          action,
        },
      }),
    );
  }

  for (const day of booking.eventDays) {
    await update({
      kind: "save_day",
      eventDayId: day.id,
      day: {
        date: day.date,
        startsAt: `${day.date}T02:00:00Z`,
        endsAt: `${day.date}T08:00:00Z`,
        guestCount: day.guestCount,
        venueId: day.venueId,
        packageId: day.packageId,
        setup: "Indoor",
        notes: null,
        services: [],
      },
    });

    await update({ kind: "confirm_day", eventDayId: day.id });
  }

  const quoteDays = [];

  for (const day of booking.eventDays) {
    const prepared = quotationPreparationSchema.parse(
      (
        await read<{ preparation: unknown }>(
          await organizer.request.get(
            api(`${path}/quotations/prepare?eventDayId=${day.id}`),
            { headers },
          ),
        )
      ).preparation,
    );
    expect(prepared.blockers).toEqual([]);

    const draft = quotationDraftSchema.parse(
      (
        await read<{ draft: unknown }>(
          await organizer.request.post(api(`${path}/quotations/draft`), {
            headers,
            data: {
              eventDayId: day.id,
              expectedScopeRevision: prepared.expectedScopeRevision,
              expectedPricingRevision: prepared.expectedPricingRevision,
              expectedDayUpdatedAt: prepared.expectedDayUpdatedAt,
              currentOffer: prepared.currentOffer,
              expectedDraftRevision: prepared.draft?.revision ?? null,
              revisionReason: null,
              items: prepared.items.map(({ item }, sortOrder) => ({
                ...item,
                sortOrder,
              })),
              reviewed: true,
            },
          }),
        )
      ).draft,
    );

    quoteDays.push({
      eventDayId: day.id,
      expectedDraftRevision: draft.revision,
      expectedPendingReviewIds: [],
    });
  }

  const quotation = bookingQuotationSchema.parse(
    (
      await read<{ quotation: unknown }>(
        await organizer.request.post(api(`${path}/quotations/send`), {
          headers,
          data: {
            requestId: randomUUID(),
            days: quoteDays,
            expiryDays: 7,
            downPayment: null,
          },
        }),
      )
    ).quotation,
  );
  const accepted = bookingQuotationSchema.parse(
    (
      await read<{ quotation: unknown }>(
        await customer.request.post(
          api(`quotations/${quotation.id}/response`),
          {
            data: { action: "accepted", message: null },
          },
        ),
      )
    ).quotation,
  );
  expect(accepted.customerResponse).toBe("accepted");

  const confirm = options.confirm ?? true;

  if (confirm) {
    const confirmation = confirmationStateSchema.parse(
      await read<unknown>(
        await organizer.request.post(api(`${path}/confirmation`), {
          headers,
          data: { quotationId: quotation.id },
        }),
      ),
    );
    expect(confirmation.confirmed?.quotation.id).toBe(quotation.id);
    expect(
      confirmation.confirmed?.quotation.days.map(
        ({ eventDayId }) => eventDayId,
      ),
    ).toEqual(booking.eventDays.map(({ id }) => id));
  }

  const saved = bookingRequestSchema.parse(
    (
      await read<{ bookingRequest: unknown }>(
        await customer.request.get(api(`booking-requests/${booking.id}`)),
      )
    ).bookingRequest,
  );
  expect(saved.eventDays.map((day) => day.status)).toEqual(
    dates.map(() => (confirm ? "scheduled" : "requested")),
  );

  return {
    bookingId: booking.id,
    customerId: buyer.id,
    organizerId: membership.id,
    organizerSlug: membership.slug,
    eventName,
    dates,
    eventDays: saved.eventDays,
    quotationId: quotation.id,
    venueId: venue.id,
  };
}

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);

  const signingIn = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/auth/login",
  );

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const response = await signingIn;
  expect(response.ok()).toBe(true);
  await page.waitForURL((url) => url.pathname.startsWith("/app"));

  return new URL("../", response.url());
}

test("racing for the third venue booking leaves the fourth for organizer review", async ({
  page: organizer,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext({ baseURL });

  try {
    const customer = await context.newPage();
    const api = await login(organizer, fixtures.organizerAdminEmails.amac);
    await login(customer, fixtures.customerEmails[0]!);

    const { venueId } = await prepareChangeBooking(customer, organizer, {
      dailyBookingLimit: 3,
    });
    await prepareChangeBooking(customer, organizer, { venueId });

    const contender = () =>
      prepareChangeBooking(customer, organizer, { venueId, confirm: false });

    const contenders = [await contender(), await contender()];

    const results = await Promise.all(
      contenders.map(({ bookingId, organizerId, quotationId }) =>
        organizer.request.post(
          new URL(
            `organizer-operations/inquiries/${bookingId}/confirmation`,
            api,
          ).href,
          {
            headers: { "X-Organizer-Id": organizerId },
            data: { quotationId },
          },
        ),
      ),
    );

    const refused = results.findIndex((response) => response.status() === 409);

    expect(results.map((response) => response.status()).sort()).toEqual([
      200, 409,
    ]);
    expect((await results[refused]!.json()).dailyCapacity).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          venueId,
          count: 3,
          limit: 3,
          projectedCount: 4,
        }),
      ]),
    );
    const fourth = contenders[refused]!;
    const countUrl = new URL(
      `organizer-operations/venues/${venueId}/daily-capacity`,
      api,
    );

    countUrl.searchParams.set("date", fourth.dates[0]);
    const denied = await customer.request.get(countUrl.href, {
      headers: { "X-Organizer-Id": fourth.organizerId },
    });

    expect(denied.status()).toBe(403);
    expect(await denied.text()).not.toContain("projectedCount");

    await organizer.goto(
      `/app/organizers/${fourth.organizerId}/messages?inquiry=${fourth.bookingId}`,
    );
    await organizer.getByRole("button", { name: "Event details" }).click();
    await organizer.getByRole("tab", { name: "Planning", exact: true }).click();
    const planning = organizer.getByRole("region", { name: "Event planning" });
    await planning.getByRole("button", { name: /July 9, 2032/ }).click();
    await planning.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(
      planning.getByText("Start time", { exact: true }),
    ).toBeVisible();
    await expect(planning.getByText("End time", { exact: true })).toBeVisible();
    const full = planning
      .getByRole("status")
      .filter({ hasText: "3 of 3 booked" });
    await expect(full).toBeVisible();
    await expect(full).toHaveCSS("background-color", "rgb(255, 243, 230)");
    await organizer.getByRole("tab", { name: "Booking", exact: true }).click();
    const confirmation = organizer.getByRole("region", {
      name: "Booking confirmation",
    });
    const warning = confirmation.getByRole("alert");
    await expect(warning).toHaveCount(1);
    await expect(
      warning.getByRole("heading", { name: "Daily booking limit reached" }),
    ).toBeVisible();

    for (const date of ["Jul 9, 2032", "Jul 10, 2032"]) {
      await expect(warning.getByText(date, { exact: false })).toHaveCount(1);
    }

    await expect(
      confirmation.getByText("3 of 3 booked", { exact: true }),
    ).toHaveCount(2);
    await expect(warning.getByText("4 if confirmed")).toHaveCount(2);
    const confirm = confirmation.getByRole("button", {
      name: "Confirm booking",
    });

    await expect(confirm).toBeDisabled();
    const acknowledge = confirmation.getByRole("checkbox", {
      name: "Allow overbooking",
    });

    await acknowledge.focus();
    await expect(acknowledge).toBeFocused();
    await acknowledge.press("Space");
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(
      confirmation.getByRole("heading", { name: "Booking confirmed" }),
    ).toBeVisible();

    const response = await customer.request.get(
      new URL(`booking-requests/${fourth.bookingId}`, api).href,
    );
    const saved = await read<{ bookingRequest: unknown }>(response);
    expect(await response.text()).not.toContain("dailyBookingLimit");
    expect(
      bookingRequestSchema
        .parse(saved.bookingRequest)
        .eventDays.map((day) => day.status),
    ).toEqual(["scheduled", "scheduled"]);

    const catalogHeaders = { "X-Organizer-Slug": fourth.organizerSlug };
    const venueUrl = new URL(`admin/venues/${venueId}`, api).href;
    const venue = await read<{
      name: string;
      dailyBookingLimit: number | null;
    }>(await organizer.request.get(venueUrl, { headers: catalogHeaders }));
    expect(venue.dailyBookingLimit).toBe(3);
    await organizer.goto(`/app/organizers/${fourth.organizerId}/catalog`);

    const openVenue = async () => {
      await organizer
        .getByRole("group", { name: "Listings", exact: true })
        .getByRole("button", { name: venue.name })
        .click();
      await organizer
        .getByRole("button", { name: `Edit ${venue.name}`, exact: true })
        .click();
    };

    await openVenue();
    const editor = organizer.getByRole("dialog", { name: "Venue editor" });
    await expect(
      editor.getByRole("complementary", { name: "Live preview" }),
    ).toContainText(venue.name);
    const limit = editor.getByLabel("Daily booking limit", { exact: true });
    await expect(limit).toHaveValue("3");
    await limit.fill("");
    await editor.getByRole("button", { name: "Save changes" }).click();
    await expect(editor).toHaveCount(0);
    await openVenue();
    await expect(limit).toHaveValue("");
    const cleared = await read<{ dailyBookingLimit: number | null }>(
      await organizer.request.get(venueUrl, { headers: catalogHeaders }),
    );
    expect(cleared.dailyBookingLimit).toBeNull();
  } finally {
    await context.close();
  }
});

test("a reschedule capacity warning is amber and requires acknowledgment", async ({
  page,
}) => {
  const api = await login(page, fixtures.organizerAdminEmails.amac);
  const profile = await read<Profile>(
    await page.request.get(new URL("me", api).href),
  );

  const organizer = profile.organizerMemberships.find(
    ({ slug, role }) => slug === "styled-by-amac" && role === "admin",
  );

  if (!organizer) throw new Error("Expected an AMAC organizer admin session");

  const move = {
    id: randomUUID(),
    bookingId: randomUUID(),
    eventDayId: randomUUID(),
    customerName: "Reschedule customer",
    eventType: "Reschedule fixture",
    kind: "reschedule",
    status: "pending",
    date: "2032-07-12",
    proposedDate: "2032-07-09",
    startsAt: null,
    endsAt: null,
    timeZone: "Asia/Manila",
    declineReason: null,
    replacementDayId: null,
    createdAt: "2032-07-01T02:00:00Z",
    decidedAt: null,
  } satisfies DayChangeRequest;
  const cancel = {
    ...move,
    id: randomUUID(),
    eventType: "Cancellation fixture",
    kind: "cancel",
    proposedDate: null,
  } satisfies DayChangeRequest;
  const queue = new URL(`organizers/${organizer.slug}/change-requests`, api);
  const cors = {
    "access-control-allow-origin": new URL(page.url()).origin,
    "access-control-allow-credentials": "true",
  };

  await page.route(queue.href, (route) =>
    route.fulfill({ headers: cors, json: { requests: [move, cancel] } }),
  );
  const decisionUrl = `${queue.href}/${move.id}/decision`;
  const venueId = randomUUID();
  let count = 3;

  await page.route(decisionUrl, (route) =>
    route.fulfill({
      status: 409,
      headers: cors,
      json: {
        error: "Daily booking limit reached",
        dailyCapacity: [
          {
            venueId,
            venueName: "Casa Amihan",
            date: move.proposedDate,
            count,
            limit: 3,
            projectedCount: count + 1,
            acknowledgement: `test-warning-${count}`,
          },
        ],
      },
    }),
  );
  await page.goto(`/app/organizers/${organizer.id}/change-requests`);
  const review = page.getByRole("complementary", { name: "Request details" });
  await review.getByRole("button", { name: "Approve reschedule" }).click();
  const dialog = page.getByRole("dialog", { name: "Approve reschedule?" });
  const approve = dialog.getByRole("button", { name: "Approve reschedule" });
  const availability = dialog.getByRole("checkbox", {
    name: /verified the proposed date/,
  });

  await expect(approve).toBeDisabled();
  await availability.check();
  await approve.click();

  const warning = dialog.getByRole("alert");
  const heading = warning.getByRole("heading", {
    name: "Daily booking limit reached",
  });

  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveCSS("font-weight", "700");
  await expect(warning.getByText("Casa Amihan · Jul 9, 2032")).toHaveCount(1);
  await expect(warning.getByText("3 of 3 booked")).toHaveCount(1);
  await expect(warning).toContainText("4 if moved");
  await expect(warning).toHaveCSS("background-color", "rgb(255, 243, 230)");
  await expect(warning).toHaveCSS("border-top-color", "rgb(239, 210, 178)");
  await expect(warning).toHaveCSS("color", "rgb(127, 74, 0)");
  await expect(approve).toBeDisabled();
  const acknowledgement = dialog.getByRole("checkbox", {
    name: "Allow overbooking",
  });

  await acknowledgement.check();
  await expect(approve).toBeEnabled();
  await availability.uncheck();
  await expect(approve).toBeDisabled();

  // A competing booking changes the warning before approval commits.
  count = 4;
  await availability.check();
  const retry = page.waitForRequest(decisionUrl);
  await approve.click();
  expect((await retry).postDataJSON()).toEqual({
    decision: "approve",
    availabilityConfirmed: true,
    acknowledgedDailyCapacity: ["test-warning-3"],
  });
  await expect(warning).toContainText("4 of 3 booked");
  await expect(warning).toContainText("5 if moved");
  await expect(acknowledgement).not.toBeChecked();
  await expect(approve).toBeDisabled();
  await dialog.getByRole("button", { name: "Go back" }).click();

  await page.getByRole("button", { name: /Cancellation fixture/ }).click();
  await review.getByRole("button", { name: "Approve cancellation" }).click();
  const cancellation = page.getByRole("dialog", {
    name: "Approve cancellation?",
  });
  await expect(
    cancellation.getByText(/the entire booking will be cancelled/),
  ).toHaveCSS("color", "rgb(148, 50, 48)");
  await expect(cancellation.getByRole("alert")).toHaveCount(0);
});

test("My events keeps filters and day actions available across screen sizes", async ({
  page,
}) => {
  test.setTimeout(60000);
  const api = await login(page, fixtures.customerEmails[0]!);
  const customer = await read<Profile>(
    await page.request.get(new URL("me", api).href),
  );
  expect(customer.role).toBe("customer");
  await page.goto("/app/events");
  const events = page.locator(".customer-events-page");
  const first = events.locator(".customer-day").first();
  const filters = events.getByRole("button", { name: /filters/i }).first();
  const organizer = events.getByRole("combobox", {
    name: "Organizer",
    exact: true,
  });
  await expect(first).toBeVisible();
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  await filters.press("Enter");
  await expect(events.getByRole("combobox")).toHaveCount(4);
  const name = await organizer.locator("option").nth(1).innerText();
  await organizer.selectOption({ index: 1 });
  await expect(
    events.locator(".customer-event-identity").first(),
  ).toContainText(name);
  await filters.click();
  await expect(organizer).toBeHidden();
  await expect(
    events.getByRole("group", { name: "Active filters" }),
  ).toContainText(name);
  await events.getByRole("button", { name: "Clear all" }).click();
  await expect(filters).toBeFocused();
  await expect(
    events.getByRole("group", { name: "Active filters" }),
  ).toHaveCount(0);
  await expect(first.locator(".customer-date-stamp")).toBeVisible();

  for (const width of [768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const stamp = first.locator(
      width > 680 ? ".customer-date-stamp" : ".customer-short-date",
    );
    await expect(stamp).toBeVisible();
    await expect(
      events.locator(".customer-event-emblem").first(),
    ).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    const more = first.locator("summary");
    await more.press("Enter");
    await expect(first.getByText("Booking details")).toBeInViewport();
    await page.keyboard.press("ArrowDown");
    await expect(first.getByText("Booking details")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(more).toBeFocused();
    await expect(first.getByText("Booking details")).toBeHidden();
  }

  // New bookings can push the seeded requests beyond the first page.
  async function loadThrough(target: Locator) {
    const earlier = events.getByRole("button", {
      name: "Load earlier requests",
    });
    const requests = events.locator(".customer-itinerary");

    while (!(await target.count()) && (await earlier.isVisible())) {
      const previous = await requests.count();
      await earlier.click();
      await expect(requests.nth(previous)).toBeAttached();
    }

    await expect(target).toBeVisible();
  }

  const pendingDay = events
    .locator(".customer-day")
    .filter({ hasText: "Change pending" })
    .first();
  await loadThrough(pendingDay);
  const pendingMenu = pendingDay.locator("summary");
  await pendingMenu.click();
  await pendingDay
    .getByRole("button", { name: "View pending request" })
    .click();
  await expect(page.getByRole("dialog")).toContainText(
    "Pending change request",
  );
  await page.keyboard.press("Escape");
  await expect(pendingMenu).toBeFocused();
  await pendingMenu.click();
  await pendingDay.getByRole("button", { name: "View quotation" }).click();
  await expect(page.getByRole("tab", { name: "Quotation" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(pendingMenu).toBeFocused();

  const needsDetails = events
    .getByRole("button", { name: "Needs details" })
    .first();
  await loadThrough(needsDetails);
  const contact = await events
    .locator(".customer-itinerary")
    .filter({ has: page.getByRole("button", { name: "Needs details" }) })
    .first()
    .locator(".customer-event-identity span")
    .innerText();
  await needsDetails.click();
  await expect(page).toHaveURL(/\/app\/messages/);
  await expect(
    page.getByRole("heading", { name: contact, exact: true }),
  ).toBeVisible();
});

test("organizer decisions affect only the requested event day", async ({
  page: organizer,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  organizer.setDefaultTimeout(15000);
  const context = await browser.newContext({ baseURL });

  try {
    const customer = await context.newPage();
    customer.setDefaultTimeout(15000);
    const api = await login(organizer, fixtures.organizerAdminEmails.amac);
    await login(customer, fixtures.customerEmails[0]!);
    const booking = await prepareChangeBooking(customer, organizer);
    const queue = `/app/organizers/${booking.organizerId}/change-requests`;
    const itinerary = customer
      .locator(".customer-itinerary")
      .filter({ hasText: booking.eventName })
      .first();
    const days = itinerary.locator(".customer-day");
    const modal = customer.getByRole("dialog");
    const decision = organizer.getByRole("dialog", {
      name: /request\?$|reschedule\?$|cancellation\?$/i,
    });
    const requests = organizer
      .getByRole("listitem")
      .filter({ hasText: booking.eventName });

    const requestChange = (index: number) =>
      days.nth(index).getByRole("button", { name: /Request a change/ });

    await customer.goto("/app/events");
    await expect(days).toHaveCount(2);
    await expect(itinerary.getByText("Confirmed", { exact: true })).toHaveCount(
      2,
    );
    await expect(modal).toHaveCount(0);

    for (const [i, day] of booking.eventDays.entries()) {
      await days
        .nth(i)
        .getByRole("button", { name: /View details/ })
        .click();
      await expect(modal.getByLabel("Event day", { exact: true })).toHaveValue(
        day.id,
      );
      await customer.keyboard.press("Escape");
      await expect(modal).toHaveCount(0);
    }

    await days.last().locator("summary").click();
    await expect(days.last().getByText("View quotation")).toBeVisible();
    await customer.keyboard.press("Escape");
    const declineReason = `Not available. ${"x".repeat(481)}`;
    // The spaces fill the field to its 500-character limit.
    const typedReason = `  ${declineReason}  `;
    expect(typedReason).toHaveLength(500);

    async function send(index: number, move = false) {
      await days.nth(index).locator("summary").click();
      await requestChange(index).click();
      await expect(modal).toContainText("stays booked");

      if (move) {
        await modal.getByLabel("Proposed date").fill("2032-07-11");
      } else {
        await modal.getByLabel("Cancel this day").check();
      }

      const sent = customer.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          r.url().endsWith("/change-requests"),
      );

      await modal.getByRole("button", { name: "Send request" }).click();
      const response = await sent;
      expect(response.ok(), String(response.status())).toBeTruthy();
      await expect(days.nth(index)).toContainText("Change pending");
      await days.nth(index).locator("summary").click();
      await expect(requestChange(index)).toHaveCount(0);
      await expect(
        days.nth(index).getByText("View pending request"),
      ).toBeVisible();
      await customer.keyboard.press("Escape");

      return (await response.json()).request.id as string;
    }
    async function decide(action: "Approve" | "Decline", move = false) {
      await organizer.goto(queue);
      const opener = requests.first().getByRole("button").first();
      await opener.press("Enter");
      const review = organizer.getByRole("complementary", {
        name: "Request details",
      });
      await expect(organizer.getByRole("dialog")).toHaveCount(0);
      await expect(review).toContainText(booking.eventName);
      await expect(
        review.getByRole("link", { name: "View booking" }),
      ).toHaveAttribute("href", /panel=booking&eventDayId=/);
      const label =
        action === "Decline"
          ? "Decline"
          : move
            ? "Approve reschedule"
            : "Approve cancellation";
      await review.getByRole("button", { name: label, exact: true }).click();
      const button = decision.getByRole("button", {
        name: action === "Decline" ? "Decline request" : label,
        exact: true,
      });

      if (action === "Decline") {
        await expect(button).toBeDisabled();
        const reason = decision.getByLabel("Reason for declining");
        await reason.fill(typedReason);
        const desktop = organizer.viewportSize()!;
        await organizer.setViewportSize({ width: 390, height: 844 });
        await expect(organizer.locator(".change-list")).toBeVisible();
        await expect(reason).toHaveValue(typedReason);
        await organizer.setViewportSize(desktop);
        await expect(organizer.locator(".change-cards")).toBeVisible();
        await expect(reason).toHaveValue(typedReason);
      }

      if (move) {
        await expect(button).toBeDisabled();
        await expect(
          decision.getByText("Venue, package and services"),
        ).toHaveCount(0);
        await decision.getByRole("checkbox").check();
      }

      await button.click();
      await expect(decision).toHaveCount(0);
      await expect(requests).toHaveCount(0);
      await expect(
        organizer.getByRole("heading", { name: "Change requests", level: 1 }),
      ).toBeFocused();
      await customer.reload();
    }
    const cancellationId = await send(1);
    await customer.reload();
    await expect(days.last()).toContainText("Change pending");
    await expect(days.first()).toContainText("Confirmed");
    const duplicate = await customer.request.post(
      new URL(
        `booking-requests/${booking.bookingId}/days/${booking.eventDays[1]!.id}/change-requests`,
        api,
      ).href,
      { data: { kind: "cancel", proposedDate: null } },
    );
    expect(duplicate.status()).toBe(200);
    expect((await duplicate.json()).request.id).toBe(cancellationId);
    const workflowUrl = new URL(
      `organizer-operations/inquiries/${booking.bookingId}/workflow`,
      api,
    ).href;
    const headers = { "X-Organizer-Id": booking.organizerId };

    async function readConfirmation() {
      const url = new URL("confirmation", workflowUrl);

      return confirmationStateSchema.parse(
        await read<unknown>(await organizer.request.get(url.href, { headers })),
      );
    }

    const workflow = await read<InquiryWorkflow>(
      await organizer.request.get(workflowUrl, { headers }),
    );
    const bypass = await organizer.request.post(workflowUrl, {
      headers,
      data: {
        requestId: randomUUID(),
        expectedRevision: workflow.revision,
        expectedBookingRevision: workflow.bookingRevision,
        action: { kind: "cancel_day", eventDayId: booking.eventDays[1]!.id },
      },
    });
    expect(bypass.status()).toBe(409);
    expect(await bypass.text()).toContain("pending request");
    await decide("Decline");
    await days.nth(1).locator("summary").click();
    await expect(requestChange(1)).toBeVisible();
    await customer.keyboard.press("Escape");
    await itinerary
      .getByText("Change request history", { exact: true })
      .click();
    await expect(itinerary.getByText("Declined", { exact: true })).toHaveCount(
      1,
    );
    const reason = itinerary.getByText(`Reason: ${declineReason}`, {
      exact: true,
    });

    await expect(reason).toBeVisible();
    await customer.setViewportSize({ width: 390, height: 844 });
    await organizer.setViewportSize({ width: 390, height: 844 });
    const originalConfirmation = await readConfirmation();
    expect(originalConfirmation.confirmed?.quotation.id).toBeDefined();
    const moveId = await send(1, true);
    await decide("Approve", true);
    await expect(days).toHaveCount(2);
    await itinerary
      .getByText("Change request history", { exact: true })
      .press("Enter");
    await expect(itinerary.getByText("Approved", { exact: true })).toHaveCount(
      1,
    );
    await expect(itinerary.getByText("Declined", { exact: true })).toHaveCount(
      1,
    );
    await expect(reason).toBeVisible();
    expect(
      await reason.evaluate((node) => node.scrollWidth),
    ).toBeLessThanOrEqual(await reason.evaluate((node) => node.clientWidth));
    await expect(itinerary.getByText("Moved", { exact: true })).toHaveCount(0);
    await expect(days.nth(1)).toContainText("Confirmed");
    const afterMove = await read<{ bookingRequest: unknown }>(
      await customer.request.get(
        new URL(`booking-requests/${booking.bookingId}`, api).href,
      ),
    );
    const movedDays = bookingRequestSchema.parse(
      afterMove.bookingRequest,
    ).eventDays;
    expect(movedDays.find((day) => day.date === "2032-07-11")?.venueId).toBe(
      booking.venueId,
    );
    expect(movedDays.find((day) => day.date === "2032-07-10")?.venueId).toBe(
      booking.venueId,
    );

    expect((await readConfirmation()).confirmed?.quotation.id).toBe(
      originalConfirmation.confirmed?.quotation.id,
    );
    const repeat = await organizer.request.post(
      new URL(
        `organizers/${booking.organizerSlug}/change-requests/${moveId}/decision`,
        api,
      ).href,
      { data: { decision: "approve", availabilityConfirmed: true } },
    );
    expect(repeat.status()).toBe(200);
    await send(1);
    await decide("Approve");
    await expect(days).toHaveCount(1);
    await expect(days.first()).toContainText("Confirmed");
    await expect(itinerary.getByText("Cancelled", { exact: true })).toHaveCount(
      0,
    );
    await itinerary
      .getByText("Change request history", { exact: true })
      .press("Enter");
    await expect(itinerary.getByText("Approved", { exact: true })).toHaveCount(
      2,
    );
    await expect(itinerary.getByText("Declined", { exact: true })).toHaveCount(
      1,
    );
    await organizer
      .getByRole("button", { name: "History", exact: true })
      .click();
    await expect(requests).toHaveCount(3);
    const finalWorkflow = await read<InquiryWorkflow>(
      await organizer.request.get(workflowUrl, { headers }),
    );
    expect(
      finalWorkflow.history.slice(0, 2).map((entry) => entry.summary),
    ).toEqual(["Event day cancelled", "Event day moved"]);
    await send(0);
    await decide("Approve");
    await expect(days).toHaveCount(0);
    await expect(itinerary.getByText("No active event days")).toBeVisible();
    await expect(
      itinerary.getByText("Cancelled", { exact: true }),
    ).toBeVisible();
    await itinerary
      .getByText("Change request history", { exact: true })
      .press("Enter");
    await expect(itinerary.getByText("Approved", { exact: true })).toHaveCount(
      3,
    );
    await expect(itinerary.getByText("Declined", { exact: true })).toHaveCount(
      1,
    );
  } finally {
    await context.close();
  }
});

test("customer cancellation closes a pending day change in both histories", async ({
  page: organizer,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(180_000);
  organizer.setDefaultTimeout(15000);
  const context = await browser.newContext({ baseURL });

  try {
    const customer = await context.newPage();
    customer.setDefaultTimeout(15000);
    const api = await login(organizer, fixtures.organizerAdminEmails.amac);
    await login(customer, fixtures.customerEmails[0]!);
    const booking = await prepareChangeBooking(customer, organizer);
    const headers = { "X-Organizer-Id": booking.organizerId };
    const closedLabel = "Closed because booking was cancelled";

    const call = (path: string) => new URL(path, api).href;

    const submitUrl = call(
      `booking-requests/${booking.bookingId}/days/${booking.eventDays[0]!.id}/change-requests`,
    );

    const decisionUrl = (id: string) =>
      call(
        `organizers/${booking.organizerSlug}/change-requests/${id}/decision`,
      );

    // A postponed day keeps the booking open for customer cancellation.
    const workflowUrl = call(
      `organizer-operations/inquiries/${booking.bookingId}/workflow`,
    );
    const workflow = await read<InquiryWorkflow>(
      await organizer.request.get(workflowUrl, { headers }),
    );
    await read<InquiryWorkflow>(
      await organizer.request.post(workflowUrl, {
        headers,
        data: {
          requestId: randomUUID(),
          expectedRevision: workflow.revision,
          expectedBookingRevision: workflow.bookingRevision,
          action: {
            kind: "postpone_day",
            eventDayId: booking.eventDays[1]!.id,
          },
        },
      }),
    );

    const earlier = await read<{ request: { id: string } }>(
      await customer.request.post(submitUrl, {
        data: { kind: "cancel", proposedDate: null },
      }),
    );
    await read(
      await organizer.request.post(decisionUrl(earlier.request.id), {
        data: { decision: "decline", declineReason: "Crew is committed" },
      }),
    );
    const pending = await read<{ request: { id: string } }>(
      await customer.request.post(submitUrl, {
        data: { kind: "reschedule", proposedDate: "2032-07-12" },
      }),
    );

    const itinerary = customer
      .locator(".customer-itinerary")
      .filter({ hasText: booking.eventName });
    const history = itinerary.locator(".customer-change-history");
    const requests = organizer
      .getByRole("listitem")
      .filter({ hasText: booking.eventName });
    const pendingTab = organizer.getByRole("button", { name: /^Pending/ });
    const historyTab = organizer.getByRole("button", {
      name: "History",
      exact: true,
    });

    async function noticeCounts() {
      const count = async (page: Page, requestHeaders?: typeof headers) => {
        const { notifications } = notificationPageSchema.parse(
          await read<unknown>(
            await page.request.get(call("notifications"), {
              headers: requestHeaders,
            }),
          ),
        );
        const counts: Record<string, number> = {};

        for (const item of notifications)
          if (
            "bookingRequestId" in item.payload &&
            item.payload.bookingRequestId === booking.bookingId
          )
            counts[item.type] = (counts[item.type] ?? 0) + 1;

        return counts;
      };

      return {
        customer: await count(customer),
        organizer: await count(organizer, headers),
      };
    }

    await customer.goto("/app/events");
    await expect(
      itinerary.getByText("Change pending", { exact: true }),
    ).toHaveCount(1);
    await history.getByText("Change request history").click();
    await expect(history.getByText("Declined", { exact: true })).toHaveCount(1);
    await expect(history.getByText(closedLabel)).toHaveCount(0);

    await organizer.goto(
      `/app/organizers/${booking.organizerId}/change-requests`,
    );
    await expect(requests).toHaveCount(1);
    const pendingCount = pendingTab.getByText(/^\d+$/);
    const pendingBefore = Number(await pendingCount.innerText());
    expect(pendingBefore).toBeGreaterThan(0);
    const noticesBefore = await noticeCounts();

    await itinerary
      .getByRole("button", { name: /View details/ })
      .first()
      .click();
    const details = customer.getByRole("dialog");
    await details.getByRole("button", { name: "Cancel request" }).click();
    await details.getByLabel("Reason for cancellation").fill("Plans changed");

    const cancelled = customer.waitForResponse(
      (response) =>
        response.request().method() === "PATCH" &&
        response
          .url()
          .endsWith(`/booking-requests/${booking.bookingId}/cancel`),
    );

    await details.getByRole("button", { name: "Confirm cancellation" }).click();
    expect((await cancelled).status()).toBe(200);
    await expect(
      details.getByRole("button", { name: "Confirm cancellation" }),
    ).toHaveCount(0);
    await customer.keyboard.press("Escape");
    await expect(details).toHaveCount(0);

    // No reload: the open list reads the closed request after the cancellation.
    async function expectCustomerHistory() {
      await expect(history.getByText(closedLabel)).toHaveCount(1);
      await expect(history.getByText("Declined", { exact: true })).toHaveCount(
        1,
      );
      await expect(
        history.getByText("Reason: Crew is committed"),
      ).toBeVisible();
      await expect(
        itinerary.getByText("Change pending", { exact: true }),
      ).toHaveCount(0);
      await expect(
        itinerary.getByRole("button", {
          name: /Request a change/,
          includeHidden: true,
        }),
      ).toHaveCount(0);
    }

    await expectCustomerHistory();

    // The organizer's open tab is stale; its decision is refused.
    await requests.getByRole("button", { name: /Review/ }).click();
    await organizer
      .getByRole("button", { name: "Decline", exact: true })
      .click();
    const decision = organizer.getByRole("dialog", {
      name: /request\?$|reschedule\?$|cancellation\?$/i,
    });
    await decision.getByLabel("Reason for declining").fill("Too late");

    const refused = organizer.waitForResponse((response) =>
      response.url().endsWith(`${pending.request.id}/decision`),
    );

    await decision
      .getByRole("button", { name: "Decline request", exact: true })
      .click();
    expect((await refused).status()).toBe(409);
    await expect(decision.getByRole("alert")).toBeVisible();

    const approval = await organizer.request.post(
      decisionUrl(pending.request.id),
      { data: { decision: "approve", availabilityConfirmed: true } },
    );
    expect(approval.status()).toBe(409);
    expect(await approval.text()).toContain("booking was cancelled");

    const noticesAfter = await noticeCounts();
    expect(noticesAfter.customer).toEqual(noticesBefore.customer);
    expect(noticesAfter.organizer).toEqual({
      ...noticesBefore.organizer,
      booking_cancelled_by_customer: 1,
    });

    await organizer.reload();
    // Other customers can still have requests in this organizer's queue.
    await expect(pendingCount).toHaveText(String(pendingBefore - 1));
    await expect(requests).toHaveCount(0);

    if (pendingBefore === 1)
      await expect(organizer.getByText("No pending requests.")).toBeVisible();

    await historyTab.click();
    await expect(requests).toHaveCount(2);
    await expect(requests.filter({ hasText: closedLabel })).toHaveCount(1);
    await expect(requests.filter({ hasText: "declined" })).toHaveCount(1);
    await requests.filter({ hasText: closedLabel }).getByRole("button").click();
    const closedReview = organizer.getByRole("complementary", {
      name: "Request details",
    });
    await expect(organizer.getByRole("dialog")).toHaveCount(0);
    await expect(closedReview.getByText(closedLabel)).toBeVisible();
    await expect(
      closedReview.getByRole("button", { name: /Approve|Decline/ }),
    ).toHaveCount(0);
    const declinedCard = requests
      .filter({ hasText: "declined" })
      .getByRole("button");
    await declinedCard.press("Enter");
    await expect(declinedCard).toHaveAttribute("aria-pressed", "true");
    await expect(closedReview).toBeFocused();
    await expect(closedReview).toContainText("Crew is committed");
    await expect(closedReview).not.toContainText(closedLabel);

    await customer.reload();
    await history.getByText("Change request history").click();
    await expectCustomerHistory();

    for (const [name, page, label] of [
      ["customer", customer, history.getByText(closedLabel)],
      ["organizer", organizer, requests.getByText(closedLabel)],
    ] as const) {
      for (const [size, viewport] of [
        ["desktop", { width: 1280, height: 800 }],
        ["mobile", { width: 390, height: 844 }],
      ] as const) {
        await page.setViewportSize(viewport);
        await label.scrollIntoViewIfNeeded();
        await expect(label).toBeInViewport({ ratio: 1 });
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <=
              document.documentElement.clientWidth,
          ),
        ).toBe(true);
        await page.screenshot({
          path: testInfo.outputPath(`${name}-${size}.png`),
          fullPage: true,
        });
      }
    }
  } finally {
    await context.close();
  }
});

test("organizer cancelling the last planned day cancels the booking once", async ({
  page: organizer,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext({ baseURL });

  try {
    const customer = await context.newPage();
    const api = await login(organizer, fixtures.organizerAdminEmails.amac);
    await login(customer, fixtures.customerEmails[0]!);
    const booking = await prepareChangeBooking(customer, organizer);
    const url = `/app/organizers/${booking.organizerId}/messages?inquiry=${booking.bookingId}`;
    const planning = organizer.getByRole("region", { name: "Event planning" });
    const itinerary = customer
      .locator(".customer-itinerary")
      .filter({ hasText: booking.eventName });

    async function openPlanning() {
      await organizer.goto(url);
      await organizer
        .getByRole("button", { name: "Event details", exact: true })
        .click();
      await organizer
        .getByRole("tab", { name: "Planning", exact: true })
        .click();
      await expect(planning).toBeVisible();
    }
    async function cancelDay(date: string, message: string) {
      await planning.getByRole("button", { name: new RegExp(date) }).click();
      await planning.getByText("Move day", { exact: true }).waitFor();
      await planning.locator('summary[aria-label="More day actions"]').click();
      await planning
        .getByRole("button", { name: "Cancel day", exact: true })
        .click();
      const command = organizer.getByRole("dialog", {
        name: `Cancel ${date.replace(", 2032", "")}?`,
      });
      await expect(command).toContainText(message);

      const saving = organizer.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname.endsWith("/workflow"),
      );

      await command
        .getByRole("button", { name: "Cancel day", exact: true })
        .click();
      expect((await saving).ok()).toBe(true);
      await expect(command).toHaveCount(0);
    }

    await customer.goto("/app/events");
    await expect(itinerary.locator(".customer-day")).toHaveCount(2);
    await openPlanning();
    await cancelDay("July 9, 2032", "The other days stay as scheduled.");
    await customer.reload();
    await expect(itinerary.locator(".customer-day")).toHaveCount(1);
    await expect(itinerary.getByText("Cancelled", { exact: true })).toHaveCount(
      0,
    );
    await cancelDay("July 10, 2032", "The whole booking will be cancelled.");
    await expect(
      planning.getByText("Planning is read-only for cancelled inquiries."),
    ).toBeVisible();
    await openPlanning();
    await expect(
      planning.getByText("Planning is read-only for cancelled inquiries."),
    ).toBeVisible();
    await expect(
      organizer.getByText("Cancelled", { exact: true }).first(),
    ).toBeVisible();

    const details = organizer.getByRole("dialog", { name: "Event details" });
    await expect(details.locator(".booking-progress")).toHaveText(
      "Booking cancelled",
    );
    await expect(
      details.getByRole("progressbar", { name: "Booking progress" }),
    ).toHaveCount(0);
    await details.getByRole("tab", { name: "Quotes", exact: true }).click();
    const quotation = details.getByRole("region", {
      name: "Booking quotation",
    });
    await expect(quotation.getByRole("status")).toHaveText("Outdated");
    await expect(
      quotation.getByText(/confirms the booking separately/),
    ).toHaveCount(0);

    await details.getByRole("tab", { name: "Booking", exact: true }).click();
    const confirmation = details.getByRole("region", {
      name: "Booking confirmation",
    });
    await expect(
      confirmation.getByRole("button", { name: "Confirm booking" }),
    ).toHaveCount(0);
    await customer.reload();
    await expect(itinerary.locator(".customer-day")).toHaveCount(0);
    await expect(
      itinerary.getByText("Cancelled", { exact: true }),
    ).toBeVisible();
    const notifications = notificationPageSchema.parse(
      await read<unknown>(
        await customer.request.get(new URL("notifications", api).href),
      ),
    ).notifications;
    expect(
      notifications.filter(
        (item) =>
          item.type === "booking_status_updated" &&
          item.payload.bookingRequestId === booking.bookingId &&
          item.payload.status === "cancelled",
      ),
    ).toHaveLength(1);
    expect(
      notifications.filter(
        (item) =>
          item.type === "event_day_updated" &&
          item.payload.bookingRequestId === booking.bookingId &&
          item.payload.eventDayId === booking.eventDays[1]!.id &&
          item.payload.change === "cancelled",
      ),
    ).toHaveLength(0);
    await customer.getByRole("button", { name: /^Notifications/ }).click();
    await expect(
      customer
        .getByRole("dialog")
        .getByText(booking.eventName, { exact: true })
        .first(),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});

test("customers can reschedule and cancel unconfirmed days immediately", async ({
  page,
}) => {
  const api = await login(page, fixtures.customerEmails[0]!);
  const eventName = `Requested day edits ${randomUUID().slice(0, 8)}`;
  // Every requested day needs at least one selection.
  const { items } = await read<{
    items: { collection: string; id: string; name: string }[];
  }>(
    await page.request.get(
      new URL("organizers/styled-by-amac/catalog", api).href,
    ),
  );

  const venueId = items.find(
    (item) => item.name === "Hiraya Garden Pavilion",
  )!.id;

  const booking = bookingRequestSchema.parse(
    (
      await read<{ bookingRequest: unknown }>(
        await page.request.post(new URL("booking-requests", api).href, {
          data: {
            submissionKey: randomUUID(),
            eventType: eventName,
            contactName: "Isabel Rivera",
            phoneNumber: "09171234567",
            timeZone: "Asia/Manila",
            requestedDays: [
              {
                date: "2032-08-09",
                startsAt: "2032-08-09T02:00:00Z",
                endsAt: "2032-08-09T08:00:00Z",
                venueId,
              },
              { date: "2032-08-10", venueId },
            ],
          },
        }),
      )
    ).bookingRequest,
  );
  const itinerary = page
    .locator(".customer-itinerary")
    .filter({ hasText: eventName });
  const rows = itinerary.locator(".customer-day");
  const editor = page.getByRole("dialog", { name: "Edit event day" });

  async function editDay(index: number) {
    const row = rows.nth(index);
    await row.locator("summary").click();
    await row.getByRole("button", { name: /Edit event day/ }).click();
    await expect(editor).toBeVisible();
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/events");
  await expect(rows).toHaveCount(2);
  await editDay(0);
  await editor.getByLabel("Proposed date").fill("2032-08-10");
  await editor.getByRole("button", { name: "Save new date" }).click();
  await expect(editor.getByRole("alert")).toContainText("already requested");
  await editor.getByLabel("Proposed date").fill("2032-08-11");
  await editor.getByRole("button", { name: "Save new date" }).click();
  await expect(editor).toHaveCount(0);

  const updated = await read<{ bookingRequest: unknown }>(
    await page.request.get(new URL(`booking-requests/${booking.id}`, api).href),
  );

  const moved = bookingRequestSchema
    .parse(updated.bookingRequest)
    .eventDays.find(({ id }) => id === booking.eventDays[0]!.id);

  expect(moved).toMatchObject({ date: "2032-08-11", status: "requested" });
  expect(new Date(moved!.startsAt!).toISOString()).toBe(
    "2032-08-11T02:00:00.000Z",
  );

  await editDay(1);
  await editor.getByLabel("Cancel this day").check();
  await editor.getByRole("button", { name: "Cancel event day" }).click();
  await expect(rows).toHaveCount(1);
  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator("time")).toHaveAttribute(
    "datetime",
    "2032-08-10",
  );
  await expect(
    itinerary.getByText("Change pending", { exact: true }),
  ).toHaveCount(0);
  const finished = await read<{ bookingRequest: unknown }>(
    await page.request.get(new URL(`booking-requests/${booking.id}`, api).href),
  );
  expect(bookingRequestSchema.parse(finished.bookingRequest).eventDays).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: booking.eventDays[0]!.id,
        status: "cancelled",
      }),
      expect.objectContaining({
        id: booking.eventDays[1]!.id,
        status: "requested",
        date: "2032-08-10",
      }),
    ]),
  );
});
