import { sql } from "kysely";
import { isOrganizerMember } from "../organizers/storefront-conversation.js";

export function visibleNotification(userId: string) {
  return sql<boolean>`case
    when notifications.type = 'booking_request_created' and notifications.payload ? 'organizerId'
    then notifications.payload->>'organizerId' = notifications.organizer_id::text
      and notifications.payload->>'bookingRequestId' = notifications.source_event_id::text
      and ${isOrganizerMember(sql.ref("notifications.organizer_id"), userId)}
      and exists (
        select 1 from booking_requests inquiry
        where inquiry.id = notifications.source_event_id
          and inquiry.organizer_id = notifications.organizer_id
          and inquiry.submitted_at is not null
          and inquiry.storefront_request_id is not null
      )
    else true end`;
}
