import { z } from "zod";
import { inquiryCatalogItemSchema } from "./inquiry-desk.js";
import { messageImageSchema } from "./message-images.js";

export const chatMessageSchema = z.object({
  id: z.string().uuid(),
  body: z.string(),
  images: z.array(messageImageSchema),
  quotationId: z.string().uuid().nullable(),
  eventDayId: z.uuid().optional(),
  inquiryMilestone: z.literal(true).optional(),
  sharedCatalog: inquiryCatalogItemSchema
    .extend({
      withdrawn: z.boolean(),
      url: z
        .string()
        .regex(/^\/o\/[^/]+\/(?:packages|services|venues)\/[^/]+$/)
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
  senderId: z.string().uuid().nullable(),
  senderRole: z.enum(["admin", "customer"]),
  senderName: z.string(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
});

export type ChatMessage = z.infer<typeof chatMessageSchema>;
