import { useId, useState } from "react";
import {
  Button,
  CatalogThumbnail,
  FormField,
  Icon,
  Input,
  SearchField,
} from "@event-management/ui";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import { requestedServiceLimitError } from "@event-management/contracts/catalog-service-terms";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import type { StorefrontListing } from "../../lib/data/salikha/storefront";
import type { InquirySelections } from "../../lib/services/salikha/storefront-intent";
import { organizerListingPrice } from "../../lib/utils/catalog/organizer-catalog";
import { servicePricingLabels } from "../../lib/utils/formatting/money";
import { BookingNoteField } from "./BookingNoteField";
import "../../styles/booking-requests/booking-wizard-choices.css";

const find = (
  items: readonly StorefrontListing[],
  collection: string,
  id?: string,
) => items.find((item) => item.collection === collection && item.id === id);

const EMPTY_SELECTION_ERROR = "Choose a package, venue, or service.";

const validHours = (value: string) => {
  const hours = Number(value);

  return (
    Number.isFinite(hours) && hours > 0 && hours <= MAX_BOOKING_ADDON_HOURS
  );
};

const validPax = (value: string) => {
  const pax = Number(value);

  return Number.isInteger(pax) && pax >= 1 && pax <= 2147483647;
};

export function bookingChoiceError(
  choice: InquirySelections,
  items: readonly StorefrontListing[],
  guestCount?: string,
): string {
  if (choice.package && !find(items, "packages", choice.package.id))
    return "Choose an available package.";

  if (choice.venue && !find(items, "venues", choice.venue.id))
    return "Choose an available venue.";

  if (!choice.package && !choice.venue && !choice.services.length)
    return EMPTY_SELECTION_ERROR;

  if (
    choice.services.length > MAX_BOOKING_ADDON_SERVICES ||
    new Set(choice.services.map((s) => s.id.toLowerCase())).size !==
      choice.services.length ||
    choice.services.some((s) => !find(items, "services", s.id))
  )
    return "Choose valid, unique services.";

  for (const service of choice.services) {
    const item = find(items, "services", service.id);

    if (service.requestedHours && !validHours(service.requestedHours))
      return `Enter valid hours for ${service.name}.`;

    if (service.requestedPax && !validPax(service.requestedPax))
      return `Enter valid pax for ${service.name}.`;

    const effectivePax = service.requestedPax
      ? Number(service.requestedPax)
      : guestCount
        ? Number(guestCount)
        : null;

    const limit = requestedServiceLimitError(
      item
        ? {
            maximumPax: item.maximumPax ?? null,
            maximumMinutes: item.maximumMinutes ?? null,
          }
        : null,
      {
        requestedHours: service.requestedHours
          ? Number(service.requestedHours)
          : null,
        requestedPax: effectivePax,
      },
    );

    if (limit) return `${service.name}: ${limit}`;

    if (
      service.notes?.includes("\0") ||
      (service.notes?.trim().length ?? 0) > MAX_SPECIAL_REQUESTS_LENGTH
    )
      return `Check the notes for ${service.name}.`;
  }

  return "";
}

export function BookingWizardChoices({
  items,
  choice,
  guestCount,
  onChange,
  issue,
}: {
  items: readonly StorefrontListing[];
  choice: InquirySelections;
  guestCount?: string;
  onChange: (choice: InquirySelections) => void;
  issue: string;
}) {
  const id = useId();
  const included =
    find(items, "packages", choice.package?.id)?.includedServiceIds ?? [];
  const [search, setSearch] = useState({
    packages: "",
    venues: "",
    services: "",
  });
  const error = issue ? bookingChoiceError(choice, items, guestCount) : "";

  const update = (
    serviceId: string,
    changes: Partial<InquirySelections["services"][number]>,
  ) =>
    onChange({
      ...choice,
      services: choice.services.map((s) =>
        s.id === serviceId ? { ...s, ...changes } : s,
      ),
    });

  return (
    <div className="choice-editor">
      {error === EMPTY_SELECTION_ERROR && (
        <p className="choice-error" role="alert">
          {error}
        </p>
      )}
      {(["packages", "venues", "services"] as const).map((collection) => {
        const label =
          collection === "packages"
            ? "Package"
            : collection === "venues"
              ? "Venue"
              : "Services";

        const available = items.filter(
          (item) => item.collection === collection,
        );

        const matches = (item: StorefrontListing) =>
          [item.name, item.description, item.location].some((value) =>
            value
              ?.toLowerCase()
              .includes(search[collection].trim().toLowerCase()),
          );

        const results = available.filter(
          (item) =>
            matches(item) ||
            item.id === choice.package?.id ||
            item.id === choice.venue?.id ||
            choice.services.some((service) => service.id === item.id),
        );

        const groupError =
          collection === "packages"
            ? error === "Choose an available package."
            : collection === "venues"
              ? error === "Choose an available venue."
              : error === "Choose valid, unique services.";

        return (
          <fieldset className="choice-group" key={collection}>
            <legend>
              {label} <span>Optional</span>
            </legend>
            {available.length > 0 && (
              <SearchField
                aria-label={`Search ${collection}`}
                type="search"
                placeholder={`Search ${collection}`}
                value={search[collection]}
                onChange={(event) =>
                  setSearch({ ...search, [collection]: event.target.value })
                }
              />
            )}
            {collection === "services" &&
              choice.services
                .filter((service) => !find(items, "services", service.id))
                .map((service) => (
                  <p key={service.id}>
                    {service.name} is unavailable.{" "}
                    <Button
                      variant="link"
                      onClick={() =>
                        onChange({
                          ...choice,
                          services: choice.services.filter(
                            (entry) => entry.id !== service.id,
                          ),
                        })
                      }
                    >
                      Remove {service.name}
                    </Button>
                  </p>
                ))}
            {!available.length ? (
              <p role="status">
                No {collection} listed yet. Contact the organizer to add one.
              </p>
            ) : !results.length ? (
              <p role="status">No {collection} match your search.</p>
            ) : (
              <div
                className={
                  collection === "services" ? "choice-services" : "choice-grid"
                }
              >
                {results.map((item) => {
                  const entry = choice.services.find((s) => s.id === item.id);

                  const selected =
                    collection === "packages"
                      ? choice.package?.id === item.id
                      : collection === "venues"
                        ? choice.venue?.id === item.id
                        : !!entry;
                  const terms =
                    collection === "services"
                      ? servicePricingLabels({
                          fixedPricePesos: item.pricePesos ?? null,
                          includedHours: item.includedHours ?? null,
                          hourlyRatePesos: item.hourlyRatePesos ?? null,
                        })
                      : null;
                  const isIncluded =
                    collection === "services" &&
                    included.includes(item.id.toLowerCase());
                  const price = isIncluded
                    ? "Included in selected package"
                    : terms
                      ? [terms.price, terms.excess].filter(Boolean).join(" · ")
                      : (organizerListingPrice(item) ?? "Price on request");
                  const image = item.imageUrl
                    ? catalogMediaSrc(item.imageUrl)
                    : undefined;

                  return (
                    <div
                      key={item.id}
                      className={`${collection === "services" ? "choice-service" : "choice-card"} ${selected ? "is-selected" : ""}`}
                    >
                      <label
                        className={
                          collection === "services"
                            ? "choice-service-select"
                            : "choice-card-select"
                        }
                      >
                        <Input
                          variant="plain"
                          type={
                            collection === "services" ? "checkbox" : "radio"
                          }
                          name={`${id}-${collection}`}
                          checked={selected}
                          aria-invalid={groupError || undefined}
                          aria-describedby={
                            groupError ? `${id}-${collection}-error` : undefined
                          }
                          disabled={
                            collection === "services" &&
                            !selected &&
                            choice.services.length >= MAX_BOOKING_ADDON_SERVICES
                          }
                          onChange={(event) => {
                            const selection = { id: item.id, name: item.name };

                            if (collection === "packages")
                              onChange({ ...choice, package: selection });
                            else if (collection === "venues")
                              onChange({ ...choice, venue: selection });
                            else
                              onChange({
                                ...choice,
                                services: event.target.checked
                                  ? [...choice.services, selection]
                                  : choice.services.filter(
                                      (s) => s.id !== item.id,
                                    ),
                              });
                          }}
                        />
                        <span className="choice-art">
                          {image ? (
                            <CatalogThumbnail src={image} />
                          ) : (
                            <Icon
                              name={
                                collection === "packages"
                                  ? "box"
                                  : collection === "venues"
                                    ? "location"
                                    : "spark"
                              }
                            />
                          )}
                        </span>
                        <span className="choice-card-copy">
                          <strong>{item.name}</strong>
                          <small>
                            {[item.location, price].filter(Boolean).join(" · ")}
                          </small>
                        </span>
                      </label>
                      {collection === "services" && entry && (
                        <>
                          <BookingNoteField
                            subject={item.name}
                            name={`notes-${item.id}`}
                            label={`Notes for ${item.name} (optional)`}
                            error={
                              error === `Check the notes for ${entry.name}.`
                                ? error
                                : undefined
                            }
                            maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                            value={entry.notes ?? ""}
                            onChange={(notes) => update(item.id, { notes })}
                          />
                          <div className="choice-service-fields">
                            <FormField
                              label={`Hours for ${item.name} (optional)`}
                              description="Enter hours, decimals allowed. Leave blank if unsure."
                              error={
                                error ===
                                `Enter valid hours for ${entry.name}.`
                                  ? error
                                  : error?.startsWith(`${entry.name}: `) &&
                                      error.includes("duration")
                                    ? error
                                    : undefined
                              }
                            >
                              {(props) => (
                                <Input
                                  {...props}
                                  type="number"
                                  min={0}
                                  max={MAX_BOOKING_ADDON_HOURS}
                                  step="any"
                                  value={entry.requestedHours ?? ""}
                                  onChange={(event) =>
                                    update(item.id, {
                                      requestedHours: event.target.value,
                                    })
                                  }
                                />
                              )}
                            </FormField>
                            <FormField
                              label={`Guests for ${item.name} (optional)`}
                              description="Defaults to the day's guest count."
                              error={
                                error ===
                                `Enter valid pax for ${entry.name}.`
                                  ? error
                                  : error?.startsWith(`${entry.name}: `) &&
                                      error.includes("pax")
                                    ? error
                                    : undefined
                              }
                            >
                              {(props) => (
                                <Input
                                  {...props}
                                  type="number"
                                  min={1}
                                  max={2147483647}
                                  step={1}
                                  value={entry.requestedPax || guestCount || ""}
                                  onChange={(event) =>
                                    update(item.id, {
                                      requestedPax: event.target.value,
                                    })
                                  }
                                />
                              )}
                            </FormField>
                            {isIncluded && (
                              <p>
                                The organizer will confirm any extra hours and
                                charges.
                              </p>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {collection === "services" &&
              choice.services.length >= MAX_BOOKING_ADDON_SERVICES && (
                <p role="status">
                  Remove a service before adding another. You can request up to{" "}
                  {MAX_BOOKING_ADDON_SERVICES}.
                </p>
              )}
            {groupError && (
              <p
                id={`${id}-${collection}-error`}
                className="choice-error"
                role="alert"
              >
                {error}
              </p>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}
