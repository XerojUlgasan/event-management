import type { VenuePin } from "@event-management/contracts/organizer-catalog";
import { sql } from "kysely";

export function venuePoint(pin: VenuePin | null) {
  return pin
    ? sql<string>`public.venue_point(${pin.longitude}, ${pin.latitude})`
    : null;
}

export function venuePinCoordinates(column: string) {
  return sql<VenuePin | null>`public.venue_pin_coordinates(${sql.ref(column)})`;
}
