import { z } from "@hono/zod-openapi";
import { inquiryReplySchema } from "@event-management/contracts/inquiry-desk";
import { MAX_MESSAGE_BODY_LENGTH } from "@event-management/contracts/limits/messages";
import { messageBodySchema } from "./schemas.js";

export const organizerReplyFields = {
  ...inquiryReplySchema.shape,
  body: z
    .string()
    .trim()
    .max(MAX_MESSAGE_BODY_LENGTH)
    .refine((body) => !body.includes("\0"), "Invalid text")
    .default(""),
};

export const organizerReplyBodySchema = messageBodySchema
  .omit({ conversationId: true })
  .extend(organizerReplyFields)
  .strict()
  .refine(
    (input) => input.body || input.catalogItem,
    "Write a message or attach a listing before sending",
  );

export const adminReplyBodySchema = messageBodySchema
  .extend(organizerReplyFields)
  .refine(
    (input) => input.body || input.catalogItem,
    "Write a message or attach a listing before sending",
  );
