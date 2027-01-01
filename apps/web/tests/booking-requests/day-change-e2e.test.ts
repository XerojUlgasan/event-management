import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { bookingRequestSchema } from "@event-management/contracts/booking-requests";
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
  options: { services?: boolean; requested?: boolean } = {},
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
          thumbnailMediaId: media.id,
          published: true,
        },
      }),
    );
  }

  const venue = await createVenue(`Day change venue ${suffix}`);
  const services: { id: string; name: string }[] = [];

  if (options.services) {
    for (const name of ["Lighting", "Music", "Catering"]) {
      const media = await read<{ id: string }>(
        await organizer.request.post(api("admin/catalog-media"), {
          headers: catalogHeaders,
          multipart: {
            file: {
              name: "wedding.jpg",
              mimeType: "image/jpeg",
              buffer: image,
            },
          },
        }),
      );
      services.push(
        await read<{ id: string; name: string }>(
          await organizer.request.post(
            api("admin/organizer-catalog/services"),
            {
              headers: catalogHeaders,
              data: {
                name: `${name} ${suffix}`,
                description: "Day change fixture",
                pricingMode: "base_excess",
                basePriceMinor: 100000,
                includedPax: 35,
                extraPaxRateMinor: 10000,
                includedMinutes: 180,
                extraHourRateMinor: 50000,
                thumbnailMediaId: media.id,
                galleryMediaIds: [media.id],
              },
            },
          ),
        ),
      );
    }
  }

  const created = await read<{ bookingRequest: unknown }>(
    await customer.request.post(api("booking-requests"), {
      data: {
        submissionKey: randomUUID(),
        eventType: eventName,
        contactName: "Isabel Rivera",
        phoneNumber: "09171234567",
        timeZone: "Asia/Manila",
        requestedDays: dates.map((date, index) => ({
          date,
          guestCount: 35,
          ...(options.requested && index === 0
            ? {
                venueKind: "customer_provided",
                venueId: null,
                customerVenue: {
                  name: "Original hotel",
                  address: "Original address",
                  instructions: null,
                },
              }
            : { venueKind: "separate", venueId: venue.id }),
          services: services
            .slice(0, 2)
            .map((item) => ({ serviceId: item.id, requestedPax: 35 })),
        })),
      },
    }),
  );

  const booking = bookingRequestSchema.parse(created.bookingRequest);
  expect(booking.customerId).toBe(buyer.id);
  expect(booking.organizerId).toBe(membership.id);
  expect(booking.eventDays.map((day) => day.date)).toEqual([...dates]);

  if (options.requested) {
    return {
      bookingId: booking.id,
      customerId: buyer.id,
      organizerId: membership.id,
      organizerSlug: membership.slug,
      eventName,
      dates,
      eventDays: booking.eventDays,
      quotationId: "",
      venueId: venue.id,
      services,
    };
  }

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
        venueKind: "separate",
        venueId: day.venueId,
        packageId: day.packageId,
        setup: "Indoor",
        notes: null,
        services: services
          .slice(0, 2)
          .map((item) => ({ serviceId: item.id, requestedPax: 35 })),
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
    confirmation.confirmed?.quotation.days.map(({ eventDayId }) => eventDayId),
  ).toEqual(booking.eventDays.map(({ id }) => id));

  const saved = bookingRequestSchema.parse(
    (
      await read<{ bookingRequest: unknown }>(
        await customer.request.get(api(`booking-requests/${booking.id}`)),
      )
    ).bookingRequest,
  );
  expect(saved.eventDays.map((day) => day.status)).toEqual([
    "scheduled",
    "scheduled",
  ]);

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
    services,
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
  expect(response.ok(), `Login failed with HTTP ${response.status()}`).toBe(true);
  await page.waitForURL((url) => url.pathname.startsWith("/app"));

  return new URL("../", response.url());
}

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

  const pendingDay = events
    .locator(".customer-day")
    .filter({ hasText: "Change pending" })
    .first();
  const pendingMenu = pendingDay.locator("summary");
  await pendingMenu.click();
  await pendingDay
    .getByRole("button", { name: "View pending request" })
    .click();
  await expect(page.getByRole("dialog")).toContainText(
    "Reschedule · pending",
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
    const pendingCount = pendingTab.locator("span");
    const pendingBefore = Number(await pendingCount.innerText());
    const noticesBefore = await noticeCounts();

    await requests.getByRole("button", { name: /Review/ }).click();
    await organizer
      .getByRole("button", { name: "Decline", exact: true })
      .click();
    const decision = organizer.getByRole("dialog", {
      name: /request\?$|reschedule\?$|cancellation\?$/i,
    });
    await decision.getByLabel("Reason for declining").fill("Too late");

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
                guestCount: 35,
                startsAt: "2032-08-09T02:00:00Z",
                endsAt: "2032-08-09T08:00:00Z",
                venueId,
              },
              { date: "2032-08-10", guestCount: 35, venueId },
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

test("scheduled venue and bundled services retain history and privacy", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240000);
  const customerContext = await browser.newContext({ baseURL });
  const organizerContext = await browser.newContext({ baseURL });
  const customer = await customerContext.newPage();
  const organizer = await organizerContext.newPage();
  customer.setDefaultTimeout(15000);
  organizer.setDefaultTimeout(15000);

  try {
    const api = await login(customer, fixtures.customerEmails[0]!);
    await login(organizer, fixtures.organizerAdminEmails.amac);
    const f = await prepareChangeBooking(customer, organizer, {
      services: true,
    });
    expect(f.eventDays.every((day) => day.services.length >= 2)).toBe(true);
    expect(
      f.eventDays.every((day) =>
        day.services.every((service) => service.serviceLineId),
      ),
    ).toBe(true);

    const getBooking = async () =>
      bookingRequestSchema.parse(
        (
          await read<{ bookingRequest: unknown }>(
            await customer.request.get(
              new URL(`booking-requests/${f.bookingId}`, api).href,
            ),
          )
        ).bookingRequest,
      );

    const original = await getBooking();
    const itinerary = customer
      .locator(".customer-itinerary")
      .filter({ hasText: f.eventName })
      .first();
    await customer.goto("/app/events");
    const days = itinerary.locator(".customer-day");
    await expect(days).toHaveCount(2);
    await days.nth(0).locator("summary").click();
    await days.nth(0).getByRole("button", { name: "Request a change" }).click();
    let modal = customer.getByRole("dialog", { name: "Request a change" });
    await modal.getByRole("radio", { name: "Change venue" }).check();
    await modal
      .getByLabel("Venue arrangement")
      .selectOption("customer_provided");
    await modal.getByLabel("Venue name", { exact: true }).fill("Fixture hotel");
    await modal
      .getByLabel("Venue address", { exact: true })
      .fill("Fixture address");
    await modal
      .getByLabel("Venue instructions (optional)")
      .fill("Fixture entrance");

    const venueSent = customer.waitForResponse(
      (r) =>
        r.request().method() === "POST" && r.url().endsWith("/change-requests"),
    );

    await modal.getByRole("button", { name: "Send request" }).click();
    const venueResponse = await venueSent;
    expect(venueResponse.status()).toBe(201);
    const venueRequest = (await venueResponse.json()).request;
    const pending = await getBooking();
    expect(pending.eventDays[0]!.venueKind).toBe(
      original.eventDays[0]!.venueKind,
    );
    const queue = `/app/organizers/${f.organizerId}/change-requests`;
    async function approve(kind: "venue" | "service") {
      await organizer.goto(queue);
      const request = organizer
        .getByRole("listitem")
        .filter({ hasText: f.eventName })
        .first();
      await request.getByRole("button").first().click();
      const details = organizer.getByRole("complementary", {
        name: "Request details",
      });
      await expect(details).toContainText(f.eventName);
      const label =
        kind === "venue" ? "Approve venue change" : "Approve service change";
      await details.getByRole("button", { name: label, exact: true }).click();
      const confirm = organizer.getByRole("dialog");

      const decision = organizer.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().endsWith("/decision"),
      );

      await confirm.getByRole("button", { name: label, exact: true }).click();
      expect((await decision).status()).toBe(200);
      await expect(confirm).toHaveCount(0);
    }
    await approve("venue");
    const venueAfter = await getBooking();
    expect(venueAfter.eventDays[0]!.id).toBe(original.eventDays[0]!.id);
    expect(venueAfter.eventDays[0]!.venueKind).toBe("customer_provided");
    expect(venueAfter.eventDays[0]!.customerVenue?.name).toBe("Fixture hotel");
    expect(venueAfter.eventDays[0]!.updatedAt).not.toBe(
      original.eventDays[0]!.updatedAt,
    );
    expect(venueAfter.status).toBe(original.status);
    const quoteResponse = await customer.request.get(
      new URL(`booking-requests/${f.bookingId}/quotations`, api).href,
    );
    const quotes = await read<{
      quotations: {
        id: string;
        status: string;
        customerResponse: string | null;
      }[];
    }>(quoteResponse);
    expect(quotes.quotations.find((q) => q.id === f.quotationId)).toMatchObject(
      { status: "outdated", customerResponse: "accepted" },
    );
    const conversations = await read<{ conversations: { id: string }[] }>(
      await customer.request.get(
        new URL(`messages/conversations?bookingRequestId=${f.bookingId}`, api)
          .href,
      ),
    );
    const conversationId = conversations.conversations[0]!.id;
    await customer.goto(`/app/messages?conversation=${conversationId}`);
    await customer
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    const panel = customer.getByRole("dialog", { name: "My event" });
    await expect(panel).toBeVisible();
    await panel
      .getByRole("button", { name: "Request a change" })
      .nth(1)
      .click();
    modal = customer.getByRole("dialog", { name: "Request a change" });
    await modal.getByRole("radio", { name: "Change services" }).check();
    const one = modal.getByRole("group", { name: "Service change 1" });
    await one.getByLabel("Action").selectOption("remove");
    await one
      .getByLabel("Service")
      .selectOption({ label: f.services[0]!.name });
    await modal.getByRole("button", { name: "Add another change" }).click();
    const two = modal.getByRole("group", { name: "Service change 2" });
    await two.getByLabel("Action").selectOption("update");
    await two
      .getByLabel("Service")
      .selectOption({ label: f.services[1]!.name });
    await two.getByLabel("Requested guests (optional)").fill("36");
    await modal.getByRole("button", { name: "Add another change" }).click();
    const three = modal.getByRole("group", { name: "Service change 3" });
    await three
      .getByLabel("Service")
      .selectOption({ label: f.services[2]!.name });

    const serviceSent = customer.waitForResponse(
      (r) =>
        r.request().method() === "POST" && r.url().endsWith("/change-requests"),
    );

    await modal.getByRole("button", { name: "Send request" }).click();
    const serviceResponse = await serviceSent;
    expect(serviceResponse.status()).toBe(201);
    const serviceRequest = (await serviceResponse.json()).request;
    await approve("service");
    const after = await getBooking();
    expect(after.eventDays[1]!.id).toBe(original.eventDays[1]!.id);
    expect(after.eventDays[1]!.updatedAt).not.toBe(
      original.eventDays[1]!.updatedAt,
    );
    expect(after.status).toBe(original.status);
    expect(after.eventDays[1]!.services.map((s) => s.serviceId)).toEqual(
      expect.arrayContaining([f.services[1]!.id, f.services[2]!.id]),
    );
    expect(after.eventDays[1]!.services.map((s) => s.serviceId)).not.toContain(
      f.services[0]!.id,
    );
    expect(
      after.eventDays[1]!.services.find(
        (s) => s.serviceId === f.services[1]!.id,
      )?.requestedPax,
    ).toBe(36);
    const history = await read<{ requests: { id: string; status: string }[] }>(
      await customer.request.get(
        new URL("booking-requests/mine/change-requests", api).href,
      ),
    );
    expect(
      history.requests
        .filter((r) => [venueRequest.id, serviceRequest.id].includes(r.id))
        .map((r) => r.status),
    ).toEqual(["approved", "approved"]);
    await customer.reload();
    await expect(
      customer.getByRole("button", { name: "Event details", exact: true }),
    ).toBeVisible();
    const mine = await read<{ requests: unknown[] }>(
      await customer.request.get(
        new URL("booking-requests/mine/change-requests", api).href,
      ),
    );
    expect(JSON.stringify(mine)).not.toContain("Fixture address");
    const otherContext = await browser.newContext({ baseURL });

    try {
      const other = await otherContext.newPage();
      await login(other, fixtures.customerEmails[1]!);
      const otherMe = await read<Profile>(
        await other.request.get(new URL("me", api).href),
      );
      expect(otherMe.id).not.toBe(f.customerId);
      const detail = await read<{ requests: unknown[] }>(
        await other.request.get(
          new URL(
            `booking-requests/mine/change-requests?requestId=${venueRequest.id}`,
            api,
          ).href,
        ),
      );
      expect(detail.requests).toHaveLength(0);
    } finally {
      await otherContext.close();
    }

    await organizer.reload();
    await expect(
      organizer.getByRole("heading", { name: "Change requests", exact: true }),
    ).toBeVisible();
    await expect(organizer.getByText("Loading change requests…")).toHaveCount(
      0,
    );
    await organizer
      .getByRole("button", { name: "History", exact: true })
      .click();
    await expect(
      organizer.getByRole("list", { name: "Request history" }),
    ).toBeVisible();
    await expect(
      organizer.getByRole("listitem").filter({ hasText: f.eventName }),
    ).toHaveCount(2);
    await customer.goto("/app/events");
    await expect(itinerary.locator(".customer-day")).toHaveCount(2);
    await itinerary
      .getByText("Change request history", { exact: true })
      .click();
    await expect(itinerary.getByText("Approved", { exact: true })).toHaveCount(
      2,
    );
    const venueHistory = itinerary
      .locator(".customer-change-history li")
      .filter({ hasText: "Venue change" });
    await venueHistory.getByRole("button", { name: "View request" }).click();
    const historyDialog = customer.getByRole("dialog", {
      name: "Change request",
    });
    await expect(historyDialog).toContainText("Day change venue");
    await expect(historyDialog).toContainText("Fixture hotel");
    await expect(historyDialog).toContainText("Fixture address");
    await customer.keyboard.press("Escape");
    const serviceHistory = itinerary
      .locator(".customer-change-history li")
      .filter({ hasText: "Service change" });
    await serviceHistory.getByRole("button", { name: "View request" }).click();
    await expect(historyDialog).toContainText(f.services[0]!.name);
    await expect(historyDialog).toContainText(f.services[1]!.name);
    await expect(historyDialog).toContainText(f.services[2]!.name);
  } finally {
    await customerContext.close();
    await organizerContext.close();
  }
});

test("requested venue edits recover from stale saves and request list failures", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240000);
  const buyerContext = await browser.newContext({ baseURL });
  const adminContext = await browser.newContext({ baseURL });
  const customer = await buyerContext.newPage(),
    organizer = await adminContext.newPage();
  customer.setDefaultTimeout(15000);
  organizer.setDefaultTimeout(15000);

  try {
    const api = await login(customer, fixtures.customerEmails[0]!);
    await login(organizer, fixtures.organizerAdminEmails.amac);
    const f = await prepareChangeBooking(customer, organizer, {
      requested: true,
      services: true,
    });
    const day = f.eventDays[0]!;
    expect(day.status).toBe("requested");
    expect(day.venueKind).toBe("customer_provided");
    const conversations = await read<{ conversations: { id: string }[] }>(
      await customer.request.get(
        new URL(`messages/conversations?bookingRequestId=${f.bookingId}`, api)
          .href,
      ),
    );
    const conversation = conversations.conversations[0]!.id;
    await customer.goto("/app/events");
    const itinerary = customer
      .locator(".customer-itinerary")
      .filter({ hasText: f.eventName })
      .first();
    const first = itinerary.locator(".customer-day").first();
    await first.locator("summary").click();
    await first.getByRole("button", { name: "Edit event day" }).click();
    const edit = customer.getByRole("dialog", { name: "Edit event day" });
    await edit.getByRole("radio", { name: "Change venue" }).check();
    await expect(edit.getByLabel("Venue name", { exact: true })).toHaveValue(
      "Original hotel",
    );
    await edit
      .getByLabel("Venue address", { exact: true })
      .fill("Customer address");
    await organizer.goto(
      `/app/organizers/${f.organizerId}/messages?inquiry=${f.bookingId}`,
    );
    await organizer
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    const details = organizer.getByRole("dialog", {
      name: "Event details",
      exact: true,
    });
    await details.getByRole("tab", { name: "Planning", exact: true }).click();
    const planning = details.getByRole("tabpanel", { name: "Planning" });
    await planning
      .getByRole("button", { name: /Needs decision$/ })
      .first()
      .click();
    await planning.getByRole("button", { name: "Edit", exact: true }).click();
    await planning
      .getByLabel("Venue name", { exact: true })
      .fill("Organizer name");

    const saving = organizer.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/workflow"),
    );

    await planning
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    expect((await saving).ok()).toBe(true);

    const stale = customer.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/requested-change"),
    );

    await edit.getByRole("button", { name: "Save venue" }).click();
    expect((await stale).status()).toBe(409);
    await edit.getByRole("button", { name: "Refresh saved day" }).click();
    await expect(edit.getByLabel("Venue name", { exact: true })).toHaveValue(
      "Organizer name",
    );
    await expect(edit.getByLabel("Venue address", { exact: true })).toHaveValue(
      "Customer address",
    );
    const acknowledge = edit.getByRole("checkbox", {
      name: "I reviewed the saved venue and my pending edits.",
    });

    if (await acknowledge.isVisible()) await acknowledge.check();

    const retry = customer.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/requested-change"),
    );

    await edit.getByRole("button", { name: "Save venue" }).click();
    expect((await retry).status()).toBe(200);
    await expect(edit).toHaveCount(0);
    await customer.reload();
    await first.locator("summary").click();
    await first.getByRole("button", { name: "Edit event day" }).click();
    await edit.getByRole("radio", { name: "Change venue" }).check();
    await expect(edit.getByLabel("Venue name", { exact: true })).toHaveValue(
      "Organizer name",
    );
    await expect(edit.getByLabel("Venue address", { exact: true })).toHaveValue(
      "Customer address",
    );
    await edit
      .getByLabel("Venue name", { exact: true })
      .fill("Customer conflict name");
    await organizer.reload();
    await organizer
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await details.getByRole("tab", { name: "Planning", exact: true }).click();
    await planning
      .getByRole("button", { name: /Needs decision$/ })
      .first()
      .click();
    await planning.getByRole("button", { name: "Edit", exact: true }).click();
    await planning
      .getByLabel("Venue name", { exact: true })
      .fill("Organizer conflict name");

    const conflictSave = organizer.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/workflow"),
    );

    await planning
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    expect((await conflictSave).ok()).toBe(true);

    const conflict = customer.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/requested-change"),
    );

    await edit.getByRole("button", { name: "Save venue" }).click();
    expect((await conflict).status()).toBe(409);
    await edit.getByRole("button", { name: "Refresh saved day" }).click();
    await expect(edit).toContainText("Organizer conflict name");
    await expect(edit.getByLabel("Venue name", { exact: true })).toHaveValue(
      "Customer conflict name",
    );
    await expect(acknowledge).toBeVisible();
    await expect(acknowledge).not.toBeChecked();
    await edit.getByRole("button", { name: "Save venue" }).click();
    await expect(edit.getByRole("alert")).toContainText(
      "Review the saved venue and your pending edits before continuing.",
    );
    await acknowledge.check();

    const reviewedSave = customer.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/requested-change"),
    );

    await edit.getByRole("button", { name: "Save venue" }).click();
    expect((await reviewedSave).status()).toBe(200);
    await customer.reload();
    await first.locator("summary").click();
    await first.getByRole("button", { name: "Edit event day" }).click();
    await edit.getByRole("radio", { name: "Change venue" }).check();
    await expect(edit.getByLabel("Venue name", { exact: true })).toHaveValue(
      "Customer conflict name",
    );
    await customer.keyboard.press("Escape");
    await organizer.reload();
    await organizer
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    await details.getByRole("tab", { name: "Planning", exact: true }).click();
    await planning
      .getByRole("button", { name: /Needs decision$/ })
      .first()
      .click();
    await expect(planning).toContainText("Customer conflict name");
    await expect(planning).toContainText("Customer address");
    const scheduled = await prepareChangeBooking(customer, organizer);
    const submit = new URL(
      `booking-requests/${scheduled.bookingId}/days/${scheduled.eventDays[0]!.id}/change-requests`,
      api,
    );
    const pending = await customer.request.post(submit.href, {
      data: { kind: "cancel", proposedDate: null },
    });
    expect(pending.status()).toBe(201);
    await customer.route(
      "**/v1/booking-requests/mine/change-requests**",
      async (route) => {
        if (route.request().method() === "GET")
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: '{"error":"simulated list failure"}',
          });
        else await route.continue();
      },
    );
    await customer.goto(`/app/messages?conversation=${conversation}`);
    await customer
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    let panel = customer.getByRole("dialog", { name: "My event" });
    await expect(panel.getByRole("alert")).toContainText(
      "Unable to load change requests",
    );
    await panel.getByRole("button", { name: "Edit event day" }).first().click();
    let requested = customer.getByRole("dialog", { name: "Edit event day" });
    await requested.getByRole("radio", { name: "Change venue" }).check();
    await requested
      .getByLabel("Venue address", { exact: true })
      .fill("Offline-list address");

    const reqsave = customer.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/requested-change"),
    );

    await requested.getByRole("button", { name: "Save venue" }).click();
    expect((await reqsave).status()).toBe(200);
    const sc = await read<{ conversations: { id: string }[] }>(
      await customer.request.get(
        new URL(
          `messages/conversations?bookingRequestId=${scheduled.bookingId}`,
          api,
        ).href,
      ),
    );
    await customer.goto(
      `/app/messages?conversation=${sc.conversations[0]!.id}`,
    );
    await customer
      .getByRole("button", { name: "Event details", exact: true })
      .click();
    panel = customer.getByRole("dialog", { name: "My event" });
    await expect(panel.getByRole("alert")).toContainText(
      "Unable to load change requests",
    );
    await expect(
      panel.getByRole("button", { name: "Request a change" }),
    ).toHaveCount(0);
    await expect(
      panel.getByRole("button", { name: "View pending request" }),
    ).toHaveCount(0);
    const verified = await read<{
      bookingRequest: {
        eventDays: { id: string; customerVenue: { address: string } | null }[];
      };
    }>(
      await customer.request.get(
        new URL(`booking-requests/${f.bookingId}`, api).href,
      ),
    );
    expect(
      verified.bookingRequest.eventDays.find((d) => d.id === day.id)
        ?.customerVenue?.address,
    ).toBe("Offline-list address");
  } finally {
    await customer.unrouteAll({ behavior: "ignoreErrors" });
    await buyerContext.close();
    await adminContext.close();
  }
});
