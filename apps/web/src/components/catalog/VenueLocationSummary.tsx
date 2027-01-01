import { useState } from "react";
import type { VenueLocation } from "@event-management/contracts/organizer-catalog";
import { Button } from "@event-management/ui";
import { VenueMap } from "./VenueMap";

/** Avoid loading one interactive map for every day of a multi-day inquiry. */
export function VenueLocationSummary({
  location,
}: {
  location: VenueLocation | null | undefined;
}) {
  const [open, setOpen] = useState(false);

  if (!location?.address.trim()) return null;

  return (
    <div className="venue-location-summary">
      <span>{location.address}</span>
      {location.pin && (
        <>
          <Button
            variant="link"
            size="small"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide map" : "Show map"}
          </Button>
          {open && <VenueMap pin={location.pin} />}
        </>
      )}
    </div>
  );
}
