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

export const inquiryCountsSchema = z.record(
  inquiryFilterSchema,
  z.number().int().nonnegative(),
);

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
  organizerName: z.string(),
  photoUrl: z.string().nullable(),
  summary: z.string().nullable(),
});

export type InquiryCatalogItem = z.infer<typeof inquiryCatalogItemSchema>;

export const inquiryCatalogPreviewSchema = z.object({
  packagePhotoUrl: z.string().nullable(),
  services: z.array(
    inquiryCatalogItemSchema
      .pick({ id: true, name: true, photoUrl: true })
      .extend({ included: z.boolean() }),
  ),
});

export type InquiryCatalogPreview = z.infer<typeof inquiryCatalogPreviewSchema>;

export const inquiryCatalogSelectionSchema = inquiryCatalogItemSchema
  .pick({ id: true, kind: true })
  .strict();

export const inquiryReplySchema = z.object({
  answeredCustomerMessageId: z.uuid().nullable().optional(),
  waitForReply: z.boolean().optional(),
  catalogItem: inquiryCatalogSelectionSchema.optional(),
});

export type InquiryReply = z.infer<typeof inquiryReplySchema>;

export const organizerConversationInboxSchema = z.object({
  items: z.array(
    z.object({
      conversationId: z.uuid().nullable(),
      inquiryId: z.uuid().nullable(),
      customerName: z.string(),
      eventType: z.string().nullable(),
      updatedAt: z.iso.datetime(),
      lastMessageId: z.uuid().nullable(),
      aiEnabled: z.boolean(),
      needsOrganizer: z.boolean(),
      preview: z.string().nullable(),
      unreadCount: z.number().int().nonnegative(),
      attention: inquiryAttentionSchema.nullable(),
    }),
  ),
  counts: inquiryCountsSchema,
  nextCursor: z.string().nullable(),
});

export type OrganizerConversationInbox = z.infer<
  typeof organizerConversationInboxSchema
>;
