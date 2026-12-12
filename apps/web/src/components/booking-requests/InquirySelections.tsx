import type { BookingRequest } from "../../lib/data/booking-requests/requests";

export function inquiryVenueLabel(details: BookingRequest["inquiryDetails"]) {
  if (details?.venue) return details.venue.name;

  if (details?.venueMode === "outside") return "Outside venue";

  if (details?.venueMode === "need_venue") return "Needs a venue";

  return null;
}

export function InquirySelections({
  details,
}: {
  details: BookingRequest["inquiryDetails"];
}) {
  if (!details) return null;

  const venue = inquiryVenueLabel(details);

  if (
    !details.dateFlexible &&
    !details.package &&
    !venue &&
    !details.venueDetails &&
    !details.datePreference &&
    !details.services.length
  )
    return null;

  return (
    <section>
      <h3>Inquiry selections</h3>
      <dl>
        {details.dateFlexible && (
          <div>
            <dt>Date flexibility</dt>
            <dd>Flexible</dd>
          </div>
        )}
        {details.package && (
          <div>
            <dt>Package</dt>
            <dd>{details.package.name}</dd>
          </div>
        )}
        {venue && (
          <div>
            <dt>Venue</dt>
            <dd>{venue}</dd>
          </div>
        )}
        {details.venueDetails && (
          <div>
            <dt>Venue details</dt>
            <dd>{details.venueDetails}</dd>
          </div>
        )}
        {details.datePreference && (
          <div>
            <dt>Date preference</dt>
            <dd>{details.datePreference}</dd>
          </div>
        )}
        {details.services.length > 0 && (
          <div>
            <dt>Services</dt>
            <dd>
              <ul>
                {details.services.map((service) => (
                  <li key={service.serviceId}>
                    {service.name}
                    {service.requestedHours != null
                      ? ` · ${service.requestedHours} ${service.requestedHours === 1 ? "hour" : "hours"}`
                      : ""}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
