import { useId, useState } from "react";
import {
  Button,
  CatalogThumbnail,
  FormField,
  Icon,
  Input,
  SearchField,
  Textarea,
} from "@event-management/ui";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import type { StorefrontListing } from "../../lib/data/salikha/storefront";
import {
  eventDaySelectionRequired,
  hasEventDaySelection,
} from "@event-management/contracts/booking-draft";
import type { InquirySelections } from "../../lib/services/salikha/storefront-intent";
import { organizerListingPrice } from "../../lib/utils/catalog/organizer-catalog";
import { servicePricingLabels } from "../../lib/utils/formatting/money";
import "../../styles/booking-requests/booking-wizard-choices.css";

const find = (
  items: readonly StorefrontListing[],
  collection: string,
  id?: string,
) => items.find((item) => item.collection === collection && item.id === id);

const baseHours = (item?: StorefrontListing) =>
  item?.pricePesos != null && item.includedHours != null
    ? item.includedHours
    : undefined;

const defaultHours = (item?: StorefrontListing) => String(baseHours(item) ?? 1);

export function prepareBookingChoice(
  choice: InquirySelections,
  items: readonly StorefrontListing[],
): InquirySelections {
  return {
    ...choice,
    services: choice.services.map((service) => ({
      ...service,
      requestedHours:
        service.requestedHours ??
        defaultHours(find(items, "services", service.id)),
    })),
  };
}

export function bookingChoiceError(
  choice: InquirySelections,
  items: readonly StorefrontListing[],
): string {
  if (choice.package && !find(items, "packages", choice.package.id))
    return "Remove or replace the unavailable package.";

  if (choice.venue && !find(items, "venues", choice.venue.id))
    return "Remove or replace the unavailable venue.";

  if (
    !hasEventDaySelection({
      packageId: choice.package?.id,
      venueId: choice.venue?.id,
      services: choice.services,
    })
  )
    return eventDaySelectionRequired;

  if (
    choice.services.length > MAX_BOOKING_ADDON_SERVICES ||
    new Set(choice.services.map((s) => s.id.toLowerCase())).size !==
      choice.services.length ||
    choice.services.some((s) => !find(items, "services", s.id))
  )
    return "Choose valid, unique services.";

  for (const service of choice.services) {
    const item = find(items, "services", service.id);
    const value = service.requestedHours ?? defaultHours(item);
    const hours = Number(value);

    if (
      !/^\d+$/.test(value) ||
      !Number.isSafeInteger(hours) ||
      hours < (baseHours(item) ?? 1) ||
      hours > MAX_BOOKING_ADDON_HOURS
    )
      return `Enter valid whole hours for ${service.name}.`;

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
  onChange,
  issue,
}: {
  items: readonly StorefrontListing[];
  choice: InquirySelections;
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
  const error = issue ? bookingChoiceError(choice, items) : "";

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
      <p role={error === eventDaySelectionRequired ? "alert" : undefined}>
        {eventDaySelectionRequired}
      </p>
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

        const single =
          collection === "packages"
            ? "package"
            : collection === "venues"
              ? "venue"
              : undefined;
        const selectedItem = single && choice[single];
        const groupError = single
          ? error === `Remove or replace the unavailable ${single}.`
          : error === "Choose valid, unique services.";

        return (
          <fieldset className="choice-group" key={collection}>
            <legend>
              {label} <span>Optional</span>
            </legend>
            {single && selectedItem && (
              <div className="choice-current">
                <span>{selectedItem.name}</span>
                <Button
                  variant="link"
                  onClick={() => onChange({ ...choice, [single]: undefined })}
                >
                  Remove {single}
                </Button>
              </div>
            )}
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
              <p role="status">No {collection} listed yet.</p>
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
                  const base = baseHours(item);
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
                                  ? [
                                      ...choice.services,
                                      {
                                        ...selection,
                                        requestedHours: defaultHours(item),
                                      },
                                    ]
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
                        <div className="choice-service-fields">
                          <FormField
                            label={`${base != null ? "Extra hours" : "Total hours"} for ${item.name}`}
                            description={
                              base != null
                                ? `${base} hours included · ${entry.requestedHours ?? defaultHours(item)} total`
                                : "Enter whole hours, starting at 1."
                            }
                            error={
                              error ===
                              `Enter valid whole hours for ${entry.name}.`
                                ? error
                                : undefined
                            }
                          >
                            {(props) => (
                              <Input
                                {...props}
                                type="number"
                                min={base != null ? 0 : 1}
                                max={
                                  base != null
                                    ? MAX_BOOKING_ADDON_HOURS - base
                                    : MAX_BOOKING_ADDON_HOURS
                                }
                                step={1}
                                value={
                                  base != null
                                    ? entry.requestedHours === ""
                                      ? ""
                                      : String(
                                          Number(
                                            entry.requestedHours ??
                                              defaultHours(item),
                                          ) - base,
                                        )
                                    : (entry.requestedHours ??
                                      defaultHours(item))
                                }
                                onChange={(event) =>
                                  update(item.id, {
                                    requestedHours:
                                      event.target.value === ""
                                        ? ""
                                        : base != null
                                          ? String(
                                              Number(event.target.value) + base,
                                            )
                                          : event.target.value,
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
                          <FormField
                            label={`Notes for ${item.name} (optional)`}
                            error={
                              error === `Check the notes for ${entry.name}.`
                                ? error
                                : undefined
                            }
                          >
                            {(props) => (
                              <Textarea
                                {...props}
                                rows={2}
                                maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                                value={entry.notes ?? ""}
                                onChange={(event) =>
                                  update(item.id, { notes: event.target.value })
                                }
                              />
                            )}
                          </FormField>
                        </div>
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
