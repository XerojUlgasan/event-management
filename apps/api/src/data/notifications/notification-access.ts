import { sql } from "kysely";
import { canAdminAccessOrganizer } from "../auth/can-admin-access-organizer.js";
import { isOrganizerMember } from "../organizers/storefront-conversation.js";
import { hasBookingSubmissionSource } from "../booking-requests/submission-source.js";
import { subscriptionReminderId } from "../subscriptions/reminders.js";

export function visibleNotification(userId: string) {
  return sql<boolean>`case
    when notifications.type = 'quotation_sent'
    then exists (
      select 1 from booking_quotations quote
      join booking_requests booking on booking.id = quote.booking_request_id
      join messages message on message.quotation_id = quote.id
      join conversations conversation on conversation.id = message.conversation_id
      where quote.id = notifications.source_event_id
        and quote.status in ('sent', 'superseded', 'outdated') and quote.sent_at is not null
        and booking.submitted_at is not null
        and booking.organizer_id = notifications.organizer_id
        and booking.customer_id = ${userId}::uuid
        and conversation.customer_id = booking.customer_id
        and conversation.booking_request_id = booking.id
        and conversation.organizer_id = booking.organizer_id
        and notifications.payload->>'quotationId' = quote.id::text
        and notifications.payload->>'bookingRequestId' = booking.id::text
        and notifications.payload->>'conversationId' = conversation.id::text
        and notifications.payload->>'version' = quote.version::text
    )
    when notifications.type = 'booking_request_created' and notifications.payload ? 'organizerId'
    then notifications.payload->>'organizerId' = notifications.organizer_id::text
      and notifications.payload->>'bookingRequestId' = notifications.source_event_id::text
      and ${isOrganizerMember(sql.ref("notifications.organizer_id"), userId)}
      and exists (
        select 1 from booking_requests inquiry
        where inquiry.id = notifications.source_event_id
          and inquiry.organizer_id = notifications.organizer_id
          and inquiry.submitted_at is not null
          and ${hasBookingSubmissionSource("inquiry", "storefront")}
      )
    when notifications.type = 'subscription_reminder'
    then notifications.payload->>'organizerId' = notifications.organizer_id::text
      and ${canAdminAccessOrganizer(sql.ref("notifications.organizer_id"), userId)}
      and exists (
        select 1 from organizer_subscriptions subscription
        where subscription.organizer_id = notifications.organizer_id
          and notifications.source_event_id = ${subscriptionReminderId(
            sql.ref("subscription.organizer_id"),
            sql`notifications.payload->>'kind'`,
            sql.ref("subscription.expires_at"),
          )}
      )
    when notifications.payload ? 'organizerId'
    then notifications.payload->>'organizerId' = notifications.organizer_id::text
      and ${canAdminAccessOrganizer(sql.ref("notifications.organizer_id"), userId)}
    else true end`;
}
