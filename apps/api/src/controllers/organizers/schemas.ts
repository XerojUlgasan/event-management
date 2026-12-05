import { z } from "@hono/zod-openapi";
import { bookingDraftFieldsSchema } from "@event-management/contracts/booking-draft";
import { createSchema } from "../booking-requests/schemas.js";
import { messageBodySchema } from "../messages/schemas.js";

const slug = z.string().min(1).max(200);

const requestId = z.string().uuid().toLowerCase();

export const slugParams = z.object({ slug });

export const resourceParams = slugParams.extend({ id: z.string().uuid() });

export const workspaceSchema = z.object({
  id: z.string().uuid(),
  slug,
  name: z.string(),
});

export const inquiryParams = z.object({ organizerId: requestId });

const collection = z.enum(["packages", "services", "venues", "showcases"]);

export const inquirySchema = z
  .strictObject({
    requestId,
    expectedCustomerId: requestId.optional(),
    eventType: createSchema.shape.eventType,
    contactName: createSchema.shape.contactName,
    phoneNumber: createSchema.shape.phoneNumber,
    timeZone: createSchema.shape.timeZone,
    requestedDays: createSchema.shape.requestedDays
      .max(366)
      .refine(
        (days) => new Set(days.map((day) => day.date)).size === days.length,
        "Choose distinct dates",
      ),
    preferredLocation: createSchema.shape.preferredVenueLocation,
    guestCount: createSchema.shape.guestCount,
    budget: bookingDraftFieldsSchema.shape.budget,
    details: createSchema.shape.specialRequests,
    listing: z.strictObject({ collection, id: requestId }).optional(),
  })
  .refine(
    (input) =>
      ![
        input.eventType,
        input.preferredLocation,
        input.details,
        input.contactName,
      ].some((value) => value?.includes("\0")),
    "Invalid text",
  );

export type InquiryInput = z.infer<typeof inquirySchema>;

export const replySchema = z.strictObject({
  requestId,
  body: messageBodySchema.shape.body.refine(
    (body) => !body.includes("\0"),
    "Invalid text",
  ),
});
