import { z } from "zod";

export const inquiryFilterSchema = z.enum([
  "all_open",
  "new",
  "needs_reply",
  "waiting",
  "follow_up_due",
  "history",
]);
export type InquiryFilter = z.infer<typeof inquiryFilterSchema>;

export const inquiryAttentionSchema = z.object({
  isNew: z.boolean(),
  needsReply: z.boolean(),
  waitingMessageId: z.uuid().nullable(),
  lastCustomerMessageId: z.uuid().nullable(),
  followUpDue: z.boolean(),
  nextAction: z.string().nullable(),
  closed: z.boolean(),
  confirmed: z.boolean(),
  latestMessage: z.string().nullable(),
});
export type InquiryAttention = z.infer<typeof inquiryAttentionSchema>;

export const inquiryCatalogKindSchema = z.enum(["package", "service", "venue"]);
export const inquiryCatalogItemSchema = z.object({
  id: z.uuid(),
  kind: inquiryCatalogKindSchema,
  name: z.string(),
});
export type InquiryCatalogItem = z.infer<typeof inquiryCatalogItemSchema>;
