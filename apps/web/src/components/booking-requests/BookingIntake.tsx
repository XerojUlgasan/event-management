import "../../styles/booking-requests/booking-intake.css";
import type { BookingService } from "../../lib/data/booking-requests/requests";
import {
  bookingHoursLabel,
  bookingOfferAmountLabel,
  servicePricingLabels,
} from "../../lib/utils/formatting/money";

export function BookingIntake({
  requestedServices,
  budget,
}: {
  requestedServices: BookingService[];
  budget: string | null;
}) {
  const services = requestedServices.filter(
    (service) => service.offer || service.origin !== "admin",
  );

  if (!services.length && !budget) return null;

  return (
    <section className="service-summary">
      {services.length > 0 && (
        <>
          <h4>Services</h4>
          <ul>
            {services.map((service, index) => {
              const original =
                service.catalogPricing && service.origin !== "admin"
                  ? servicePricingLabels(service.catalogPricing)
                  : null;
              const amount = service.offer
                ? bookingOfferAmountLabel(service.offer)
                : null;

              return (
                <li key={service.id ?? `${service.name}-${index}`}>
                  <div>
                    <strong>{service.name}</strong>
                    {service.origin !== "admin" && (
                      <span>
                        Requested · {bookingHoursLabel(service.hours)}
                        {service.included
                          ? " · Included in package"
                          : !service.offer
                            ? " · For review"
                            : ""}
                      </span>
                    )}
                    {original && (
                      <span>
                        Original rate ·{" "}
                        {[original.price, original.excess]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    )}
                    {service.offer && (
                      <span>
                        Offered · {bookingHoursLabel(service.offer.totalHours)}
                      </span>
                    )}
                    {service.notes && <small>{service.notes}</small>}
                  </div>
                  {amount && <b>{amount}</b>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {budget && (
        <p>
          <span>Budget</span>
          {budget}
        </p>
      )}
    </section>
  );
}
