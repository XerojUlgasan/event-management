import type { MessageImage } from "@event-management/contracts/message-images";
import type { ChatMessage } from "@event-management/contracts/messages";
import type { MessageWithSender } from "../data/messages/types.js";
import { inquiryCatalogItemSchema } from "@event-management/contracts/inquiry-desk";

export function messageDto(
  row: MessageWithSender,
  _organizerId?: string | null,
): ChatMessage {
  const role = row.sender_role === "admin" ? "admin" : "customer";
  const sharedCatalog = inquiryCatalogItemSchema.safeParse(row.shared_catalog);

  const destination = row.shared_catalog_destination;

  return {
    id: row.id,
    images: (row.images ?? []).map((value) => {
      const image = value as {
        id: string;
        mime_type: MessageImage["mimeType"];
        byte_size: number;
      };

      return {
        id: image.id,
        url: `/v1/message-images/${image.id}`,
        mimeType: image.mime_type,
        byteSize: image.byte_size,
      };
    }),
    body: row.body,
    quotationId: row.quotation_id ?? null,
    ...(role === "admin" && row.inquiry_milestone
      ? { inquiryMilestone: true as const }
      : {}),
    ...(role === "admin" && sharedCatalog.success
      ? {
          sharedCatalog: {
            ...sharedCatalog.data,
            photoUrl: sharedCatalog.data.photoUrl
              ? `${sharedCatalog.data.photoUrl}/messages/${row.id}`
              : null,
            url: destination
              ? `/o/${encodeURIComponent(destination.organizerSlug)}/${sharedCatalog.data.kind}s/${encodeURIComponent(destination.listingSlug)}`
              : null,
            withdrawn: !destination,
          },
        }
      : {}),
    senderId: row.sender_id,
    senderRole: role,
    senderName:
      row.sender_display_name ??
      row.sender_email ??
      (role === "customer" ? "Customer" : "Clemora team"),
    createdAt: row.created_at.toISOString(),
    readAt: row.read_at?.toISOString() ?? null,
  };
}
