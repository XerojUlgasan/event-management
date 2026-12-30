import { readFile } from "node:fs/promises";
import {
  notificationContentSchema,
  type NotificationContent,
} from "@event-management/contracts/notifications";
import { checkMessageImages } from "../../services/messages/prepare-message-images.js";
import type { BookingStatus, MessageSenderRole } from "../types.js";
import { ensureSeedAssetStored } from "./asset-upload.js";
import { seedCalendar } from "./calendar.js";
import {
  addUtcDays,
  manilaInterval,
  scenarioId,
  type SeedDb,
} from "./context.js";
import type { InquiryFixture } from "./rollout-inquiries.js";

// The first eleven scenarios have long-lived IDs and their own pricing examples.
function statusFor(index: number): BookingStatus {
  if (index <= 34) return "accepted";

  if (index <= 40) return "needs_details";

  if (index <= 47) return "under_review";

  return index <= 53 ? "declined" : "cancelled";
}

const topics = {
  Wedding: [
    "Could we leave a clear aisle for the processional?",
    "We can move the guest tables back and mark the aisle before setup.",
    "garden-ceremony.jpg",
  ],
  Debut: [
    "Can we keep the middle of the room open for the family dance?",
    "We can place the tables along the sides and reserve the center for dancing.",
    "birthday-round-table.jpg",
  ],
  Birthday: [
    "Could we keep the cake table away from the entrance?",
    "We can place it beside the family table for the candle ceremony.",
    "birthday-dining-room.jpg",
  ],
  Corporate: [
    "Will everyone have a clear view of the presentations?",
    "We can stagger the seating and check sightlines with your speaker.",
    "studio-stage.jpg",
  ],
  Graduation: [
    "Could families take pictures after the recognition program?",
    "We can leave the stage clear for family photos after the awards.",
    "studio-audience.jpg",
  ],
  Christening: [
    "Can we reserve a quiet table for parents with infants?",
    "We can reserve the side nearest the exit and away from the speakers.",
    "garden-place-settings.jpg",
  ],
  Other: [
    "Could we arrange a long table for a family reunion?",
    "We can join the tables and put the place cards out before you arrive.",
    "anniversary-long-table.jpg",
  ],
};

export function scenario(db: SeedDb, input: InquiryFixture) {
  const { organizerId, customer, adminId, index, now, catalog } = input;
  const bookingId = scenarioId(
    `rollout:inquiry:${organizerId}:${customer.id}${index >= 30 ? ":repeat" : ""}`,
  );

  const key = (part: string) => scenarioId(`rollout:${part}:${bookingId}`);

  const conversationId = key("conversation");
  const calendar = seedCalendar(now);
  const submittedAt = calendar.submittedAt(index);

  const at = (minutes: number) =>
    new Date(submittedAt.getTime() + minutes * 60000);

  const status = statusFor(index);
  const confirmed = index <= 25;
  const revised = index <= 22;
  const quoted = index <= 40 || (index >= 48 && index <= 50);
  const draft = index === 39 || index === 40;
  const cancelSecondDay = index >= 11 && index <= 13;
  const twoDays =
    index <= 18 ||
    index === 22 ||
    (index >= 41 && index <= 47) ||
    (index >= 51 && index <= 56);
  // Shift the second inquiry so a returning customer sees a different event type.
  const packageIndex = 2 + ((index + (index >= 30 ? 3 : 0)) % 10);
  const pkg = catalog.packages[packageIndex];
  const eventType = pkg.event_type as keyof typeof topics;
  const [question, answer, photo] = topics[eventType];

  const days = Array.from({ length: twoDays ? 2 : 1 }, (_, position) => {
    const withPackage =
      index <= 45 ||
      (index === 46 && position === 0) ||
      (index >= 48 && index <= 50);
    const withVenue = !withPackage || (index >= 41 && index <= 43);

    const alternatives = catalog.venues.filter(
      (v) =>
        !withPackage ||
        (v.id !== pkg.venue_id && v.max_guests >= pkg.max_guests),
    );

    const venue = withVenue
      ? alternatives[(index + position) % alternatives.length]
      : null;
    const guestCount = Math.min(
      pkg.max_guests,
      venue?.max_guests ?? 180,
      24 + ((index * 11) % 78),
    );

    // Package inclusions occupy consecutive slots from packageIndex. Pick standalone extras.
    const extras = catalog.services
      .slice(2)
      .filter((_, i) => i + 2 < packageIndex || i + 2 >= packageIndex + 3);

    const services = Array.from(
      { length: index >= 51 && index <= 56 ? 3 : 2 },
      (_, i) => extras[(index + position + i) % extras.length],
    );

    return {
      id: key(`day:${position}`),
      ...manilaInterval(calendar.eventDate(index, position)),
      guestCount,
      services,
      venue,
      pkg: withPackage ? pkg : null,
    };
  });

  const payload = { bookingRequestId: bookingId };
  async function notify(
    source: string,
    user: string,
    entry: NotificationContent,
    time: Date,
  ) {
    const { type, payload } = notificationContentSchema.parse(entry);
    await db
      .insertInto("notifications")
      .values({
        id: key(`notification:${source}:${type}`),
        source_event_id: source,
        organizer_id: organizerId,
        recipient_user_id: user,
        type,
        payload: JSON.stringify(payload),
        created_at: time,
        read_at: index % 3 === 0 ? null : time,
      })
      .execute();
  }
  async function audit(
    action: string,
    entity: string,
    id: string,
    actor: string,
    time: Date,
    metadata: Record<string, unknown> = payload,
  ) {
    await db
      .insertInto("audit_events")
      .values({
        id: key(
          action === "booking_request.submitted_manual"
            ? "submitted-audit"
            : `audit:${action}:${id}`,
        ),
        action,
        entity_type: entity,
        entity_id: id,
        actor_id: actor,
        organizer_id: organizerId,
        metadata: JSON.stringify(metadata),
        created_at: time,
      })
      .execute();
  }
  async function message(
    minute: number,
    role: MessageSenderRole,
    body: string,
    options: {
      quote?: string;
      milestone?: "booking_confirmed" | "event_day_cancelled";
      unread?: boolean;
    } = {},
  ) {
    const id = key(`message:${minute}`);
    await db
      .insertInto("messages")
      .values({
        id,
        conversation_id: conversationId,
        sender_id: role === "customer" ? customer.id : adminId,
        sender_role: role,
        body,
        quotation_id: options.quote ?? null,
        inquiry_milestone: options.milestone ?? null,
        created_at: at(minute),
        read_at: options.unread ? null : at(minute + 1),
      })
      .execute();

    return id;
  }
  async function referencePhoto(messageId: string) {
    const id = key("reference-photo");
    const file = await readFile(
      new URL(`./assets/showcases/${photo}`, import.meta.url),
    );
    const [image] = await checkMessageImages([
      new File([file], photo, { type: "image/jpeg" }),
    ]);
    const storageKey = `messages/${conversationId}/${id}.jpg`;
    await ensureSeedAssetStored(storageKey, file, image.mimeType, photo);
    await db
      .insertInto("message_images")
      .values({
        id,
        message_id: messageId,
        position: 0,
        storage_key: storageKey,
        mime_type: image.mimeType,
        byte_size: file.length,
        content_hash: image.contentHash,
      })
      .execute();
  }

  return {
    ...input,
    bookingId,
    conversationId,
    status,
    confirmed,
    revised,
    quoted,
    draft,
    cancelSecondDay,
    days,
    eventType,
    question,
    answer,
    submittedAt,
    payload,
    key,
    at,
    audit,
    notify,
    message,
    referencePhoto,
    followUp: addUtcDays(new Date(calendar.today), (index % 5) - 2),
  };
}

export type Scenario = ReturnType<typeof scenario>;
