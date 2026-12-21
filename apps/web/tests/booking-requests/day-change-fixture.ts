import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type APIResponse, type Page } from "@playwright/test";
import { bookingRequestSchema } from "@event-management/contracts/booking-requests";
import {
  applicableInquiryDayChecks,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { confirmationStateSchema } from "@event-management/contracts/inquiry-confirmation";
import {
  bookingQuotationSchema,
  quotationPreparationSchema,
  quotationDraftSchema,
} from "@event-management/contracts/quotations";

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
export async function prepareChangeBooking(customer: Page, organizer: Page) {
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
  const media = await read<{ id: string }>(
    await organizer.request.post(api("admin/catalog-media"), {
      headers: catalogHeaders,
      multipart: {
        file: { name: "wedding.jpg", mimeType: "image/jpeg", buffer: image },
      },
    }),
  );
  const venue = await read<{ id: string }>(
    await organizer.request.post(api("admin/venues"), {
      headers: catalogHeaders,
      data: {
        name: `Day change venue ${suffix}`,
        description: "Day change fixture",
        location: "Davao",
        maxGuests: 100,
        fixedPricePesos: 15000,
        thumbnailMediaId: media.id,
        published: true,
        sections: [
          {
            id: randomUUID(),
            title: "",
            widgets: [
              {
                id: randomUUID(),
                type: "photo",
                x: 0,
                y: 0,
                w: 12,
                h: 6,
                markdown: "",
                media,
                alt: "Wedding fixture photo",
                caption: "",
              },
            ],
          },
        ],
      },
    }),
  );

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

    for (const group of applicableInquiryDayChecks(day))
      await update({
        kind: "record_check",
        eventDayId: day.id,
        group,
        status: "works",
        note: null,
      });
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
              terms: null,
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
            terms: null,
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

  for (const day of booking.eventDays) {
    const quoteDay = quotation.days.find((item) => item.eventDayId === day.id);

    if (!quoteDay) throw new Error(`Missing quotation for event day ${day.id}`);

    const confirmation = confirmationStateSchema.parse(
      await read<unknown>(
        await organizer.request.post(api(`${path}/confirmation`), {
          headers,
          data: { eventDayId: day.id, quotationId: quoteDay.id },
        }),
      ),
    );
    expect(confirmation.brief?.day.id).toBe(day.id);
  }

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
  };
}
