import { z } from "@hono/zod-openapi";
import { organizerReplyFields } from "../messages/inquiry-reply.js";

export const organizerSlugSchema = z.string().min(1).max(200);

const requestId = z.string().uuid().toLowerCase();

export const slugParams = z.object({ slug: organizerSlugSchema });

export const resourceParams = slugParams.extend({ id: z.string().uuid() });

export const workspaceSchema = z.object({
  id: z.string().uuid(),
  slug: organizerSlugSchema,
  name: z.string(),
});

export const inquiryParams = z.object({ organizerId: requestId });

export { organizerInquirySchema as inquirySchema } from "@event-management/contracts/organizer-inquiry";
export type { OrganizerInquiryInput as InquiryInput } from "@event-management/contracts/organizer-inquiry";

export const replySchema = z
  .strictObject({
    requestId,
    ...organizerReplyFields,
  })
  .refine(
    (input) => input.body || input.catalogItem,
    "Write a message or attach a listing before sending",
  );
