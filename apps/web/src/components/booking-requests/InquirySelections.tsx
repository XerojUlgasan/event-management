import type { BookingRequest } from "../../lib/data/booking-requests/requests";

export function inquiryVenueLabel(details: BookingRequest["inquiryDetails"]) {
  return (
    details.venue?.name ??
    (details.venueMode === "outside"
      ? "Outside venue"
      : details.venueMode === "need_venue"
        ? "Needs a venue"
        : details.venuePreference)
  );
}

export function InquirySelections({
  details,
}: {
  details: BookingRequest["inquiryDetails"];
}) {
  const venue = inquiryVenueLabel(details);

  return (
    <>
      {details.datePreference && (
        <div>
          <dt>Date preference</dt>
          <dd>{details.datePreference}</dd>
        </div>
      )}
      <div>
        <dt>Guest count</dt>
        <dd>{details.guestCount?.toLocaleString("en-PH") ?? "Not provided"}</dd>
      </div>
      <div>
        <dt>Package</dt>
        <dd>{details.package?.name ?? "No package specified"}</dd>
      </div>
      <div>
        <dt>Venue</dt>
        <dd>{venue ?? "Not provided"}</dd>
      </div>
      {details.venuePreference && details.venuePreference !== venue && (
        <div>
          <dt>Venue preference</dt>
          <dd>{details.venuePreference}</dd>
        </div>
      )}
    </>
  );
}
