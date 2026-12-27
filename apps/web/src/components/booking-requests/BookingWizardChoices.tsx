import { inquiryListingChoice } from "../../lib/services/salikha/storefront-intent";
import { useId, useState, type ReactNode } from "react";
import {
  Button,
  FormField,
  Icon,
  Input,
  QuantityStepper,
  SearchField,
  type IconName,
} from "@event-management/ui";
import {
  additionalGuests,
  chargesPerGuest,
  includesService,
  isSeparateVenue,
  packageEventMinutes,
  type PackageAddonChoice,
} from "@event-management/contracts/booking-day-choices";
import { requestedServiceLimitError } from "@event-management/contracts/catalog-service-terms";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_PACKAGE_ADDON_QUANTITY,
  MAX_SPECIAL_REQUESTS_LENGTH,
  MAX_VENUE_MINUTES,
} from "@event-management/contracts/limits/booking-requests";
import type { StorefrontListing } from "../../lib/data/salikha/storefront";
import {
  maxInquiryGuests,
  type InquiryCollection,
  type InquiryDay,
  type InquirySelection,
  type InquirySelections,
} from "../../lib/services/salikha/storefront-intent";
import { formatClockTime } from "../../lib/utils/formatting/dates";
import { organizerListingPrice } from "../../lib/utils/catalog/organizer-catalog";
import { CatalogChoiceGrid } from "../catalog/CatalogChoiceGrid";
import { BookingNoteField } from "./BookingNoteField";
import {
  chooseInquiryPackage,
  findListing,
  hoursLabel,
  moneyLabel,
  venueChangeMessage,
  type BookingWizardDay,
} from "./booking-wizard-day";
import "../../styles/booking-requests/booking-wizard-choices.css";

const groupIcons = {
  packages: "box",
  venues: "location",
  services: "spark",
} satisfies Record<InquiryCollection, IconName>;

function ListingPicker({
  items,
  collection,
  picked,
  onSelect,
  limit,
}: {
  items: readonly StorefrontListing[];
  collection: InquiryCollection;
  picked: readonly InquirySelection[];
  onSelect: (item: StorefrontListing, checked: boolean) => void;
  limit?: boolean;
}) {
  const id = useId();
  const [search, setSearch] = useState("");

  const selected = (item: StorefrontListing) =>
    picked.some((entry) => entry.id === item.id);

  const matches = items.filter(
    (item) =>
      selected(item) ||
      [item.name, item.description, item.location].some((value) =>
        value?.toLowerCase().includes(search.trim().toLowerCase()),
      ),
  );

  if (!items.length)
    return <p className="choice-hint">No {collection} listed yet.</p>;

  return (
    <>
      {items.length > 4 && (
        <SearchField
          aria-label={`Search ${collection}`}
          type="search"
          placeholder={`Search ${collection}`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      {matches.length ? (
        <CatalogChoiceGrid
          type={collection === "services" ? "checkbox" : "radio"}
          name={id}
          choices={matches.map((item) => {
            const price = organizerListingPrice(item) ?? "Price on request";
            const terms =
              collection === "packages" && item.maxGuests != null
                ? `${item.maxGuests} guests included`
                : collection === "venues" && item.maxGuests != null
                  ? `Up to ${item.maxGuests} guests`
                  : item.location;

            return {
              ...inquiryListingChoice(item),
              icon: groupIcons[collection],
              imageUrl: item.imageUrl,
              subline: [price, terms].filter(Boolean).join(" · "),
              selected: selected(item),
              disabled: limit && !selected(item),
            };
          })}
          onSelect={(itemId, checked) => {
            const item = findListing(matches, collection, itemId);

            if (item) onSelect(item, checked);
          }}
        />
      ) : (
        <p role="status">No {collection} match your search.</p>
      )}
    </>
  );
}

function SelectionPanel({
  name,
  description,
  icon,
  price,
  actions,
  children,
}: {
  name: string;
  description?: string;
  icon: IconName;
  price: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="choice-panel">
      <div className="choice-panel-heading">
        <span className="choice-panel-icon">
          <Icon name={icon} size={22} />
        </span>
        <div>
          <h4>{name}</h4>
          {description && <p>{description}</p>}
        </div>
        <strong>{price}</strong>
        {actions && <div className="choice-panel-actions">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

function CapacityWarning({
  venue,
  guests,
}: {
  venue?: StorefrontListing;
  guests: number | null;
}) {
  if (
    !venue ||
    venue.maxGuests == null ||
    guests == null ||
    guests <= venue.maxGuests
  )
    return null;

  return (
    <p className="choice-warning" role="status">
      {venue.name} holds up to {venue.maxGuests} guests and you have {guests}.
      You can still send your request, and the organizer will help you sort it
      out.
    </p>
  );
}

function ChoiceQuantity({
  label,
  description,
  value,
  max,
  amount,
  onChange,
}: {
  label: string;
  description?: string;
  value: number;
  max?: number;
  amount?: number | null;
  onChange: (quantity: number) => void;
}) {
  return (
    <div className="choice-quantity">
      <div>
        <strong>{label}</strong>
        {description && <small>{description}</small>}
      </div>
      <QuantityStepper
        label={label}
        value={value}
        max={max}
        onChange={onChange}
      />
      <span className="choice-amount">
        {amount === undefined ? "—" : moneyLabel(amount)}
      </span>
    </div>
  );
}

function ServicePanel({
  service,
  model,
  onChange,
}: {
  service: BookingWizardDay["services"][number];
  model: BookingWizardDay;
  onChange: (entry: InquirySelections["services"][number]) => void;
}) {
  const { item, entry, terms, packageRow } = service;
  const { pkg, estimate, normalized } = model;
  const included = includesService(pkg, item.id);

  const pax = normalized.services.find(
    ({ serviceId }) => serviceId === item.id,
  )?.requestedPax;

  const guestField = chargesPerGuest(terms);
  const hourField =
    (terms.pricingMode === "base_excess" && terms.includedMinutes !== null) ||
    (terms.pricingMode === "rate" && terms.rateUnit === "hour");
  const extraGuests = included && terms.includedPax !== null;
  const extraHours = included || terms.pricingMode === "base_excess";
  const basePax = terms.includedPax ?? 0;
  const baseHours = (terms.includedMinutes ?? 0) / 60;
  const effectiveGuests = pax ?? (extraGuests ? basePax : null);
  const dayGuests = normalized.guestCount;
  const moreGuests =
    effectiveGuests != null && dayGuests != null
      ? Math.min(dayGuests, terms.maximumPax ?? dayGuests) - effectiveGuests
      : 0;
  const guestError =
    entry.requestedPax &&
    (!/^\d+$/.test(entry.requestedPax) ||
      Number(entry.requestedPax) < (extraGuests ? basePax : 1) ||
      Number(entry.requestedPax) > (terms.maximumPax ?? maxInquiryGuests))
      ? `Enter ${extraGuests ? "additional " : ""}guests within ${item.name}’s limit of ${terms.maximumPax ?? maxInquiryGuests} total guests.`
      : undefined;
  const hourError = entry.requestedHours
    ? (requestedServiceLimitError(terms, {
        requestedHours: Number(entry.requestedHours),
      }) ??
      (Number(entry.requestedHours) < (extraHours ? baseHours : 0) ||
      Number(entry.requestedHours) > MAX_BOOKING_ADDON_HOURS
        ? "Enter valid hours for this service."
        : undefined))
    : undefined;

  const price = estimate?.lines.find(
    ({ source, sourceId, part }) =>
      source === "service" && sourceId === item.id && part === "base",
  );

  const base = [
    guestField && !extraGuests && terms.includedPax != null
      ? `${terms.includedPax} guests included`
      : "",
    guestField && extraGuests ? `${basePax} guests included` : "",
    extraHours && terms.includedMinutes != null
      ? `${hoursLabel(terms.includedMinutes)} included`
      : "",
    terms.pricingMode === "fixed" && !included ? "Fixed price" : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <SelectionPanel
      name={item.name}
      icon="spark"
      description={base}
      price={included ? "Included" : moneyLabel(price?.amountMinor ?? null)}
    >
      {(guestField || hourField) && (
        <div className="choice-service-fields">
          {guestField && (!included || packageRow?.allowExtraGuests) && (
            <FormField
              label={`${extraGuests ? "Additional guests" : "Guests"} for ${item.name}`}
              description={
                terms.extraPaxRateMinor != null
                  ? `${moneyLabel(terms.extraPaxRateMinor)} per additional guest`
                  : undefined
              }
              error={guestError || undefined}
            >
              {(field) => (
                <Input
                  {...field}
                  type="number"
                  step={1}
                  min={extraGuests ? 0 : 1}
                  max={
                    terms.maximumPax == null
                      ? maxInquiryGuests
                      : terms.maximumPax - (extraGuests ? basePax : 0)
                  }
                  value={
                    extraGuests
                      ? entry.requestedPax
                        ? String(Number(entry.requestedPax) - basePax)
                        : "0"
                      : (entry.requestedPax ?? pax ?? "")
                  }
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    onChange({
                      ...entry,
                      requestedPax:
                        extraGuests && value
                          ? Number(value) === 0
                            ? undefined
                            : String(basePax + Number(value))
                          : value || undefined,
                    });
                  }}
                />
              )}
            </FormField>
          )}
          {hourField && (!included || packageRow?.allowExtraHours) && (
            <FormField
              label={`${extraHours ? "Additional hours" : "Hours"} for ${item.name}`}
              description={
                terms.extraHourRateMinor != null
                  ? `${moneyLabel(terms.extraHourRateMinor)} per additional hour`
                  : undefined
              }
              error={hourError}
            >
              {(field) => (
                <Input
                  {...field}
                  type="number"
                  step="any"
                  min={0}
                  max={
                    terms.maximumMinutes == null
                      ? MAX_BOOKING_ADDON_HOURS
                      : terms.maximumMinutes / 60 - (extraHours ? baseHours : 0)
                  }
                  value={
                    extraHours
                      ? entry.requestedHours
                        ? String(
                            Number(
                              (
                                Number(entry.requestedHours) - baseHours
                              ).toFixed(6),
                            ),
                          )
                        : "0"
                      : (entry.requestedHours ?? "")
                  }
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    onChange({
                      ...entry,
                      requestedHours:
                        extraHours && value
                          ? Number(value) === 0
                            ? undefined
                            : String(baseHours + Number(value))
                          : value || undefined,
                    });
                  }}
                />
              )}
            </FormField>
          )}
        </div>
      )}
      {guestField &&
        !guestError &&
        effectiveGuests != null &&
        dayGuests != null &&
        effectiveGuests < dayGuests && (
          <div className="choice-coverage">
            <p>
              {item.name} covers {effectiveGuests} of your {dayGuests} guests.
            </p>
            {moreGuests > 0 && (!included || packageRow?.allowExtraGuests) && (
              <Button
                variant="secondary"
                onClick={() =>
                  onChange({
                    ...entry,
                    requestedPax: String(effectiveGuests + moreGuests),
                  })
                }
              >
                Add {moreGuests} more
              </Button>
            )}
          </div>
        )}
      <BookingNoteField
        label={`Notes for ${item.name} (optional)`}
        subject={item.name}
        maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
        placeholder="Add a note for this service…"
        value={entry.notes ?? ""}
        onChange={(notes) => onChange({ ...entry, notes })}
      />
    </SelectionPanel>
  );
}

export function BookingWizardChoices({
  items,
  day,
  model,
  onChange,
  issue,
  sharedItems,
  endTime,
}: {
  items: readonly StorefrontListing[];
  day: InquiryDay;
  model: BookingWizardDay;
  onChange: (day: InquiryDay) => void;
  issue: string;
  sharedItems?: boolean;
  endTime?: string;
}) {
  const venueMode = useId();
  const [changePackage, setChangePackage] = useState(false);
  const choice = day.selections;
  const { pkg, packageItem, venueItem, keptVenue, normalized, estimate } =
    model;
  const eventMinutes = pkg
    ? packageEventMinutes(pkg, normalized.packageAddons)
    : null;
  const separate = Boolean(normalized.venueId);
  const chooseSeparate = separate || choice.chooseVenue;
  const actualVenue = separate ? venueItem : keptVenue;

  const guestRate = pkg?.addons.find(
    ({ unit }) => unit === "guest",
  )?.priceMinor;

  const overtime = estimate?.lines.find(({ part }) => part === "overtime");

  const available = (collection: InquiryCollection) =>
    items.filter((item) => item.collection === collection);

  function update(
    changes: Partial<InquirySelections>,
    guestCount = day.guestCount,
  ) {
    onChange({ ...day, guestCount, selections: { ...choice, ...changes } });
  }

  function pickPackage(item: StorefrontListing | null) {
    setChangePackage(false);

    const selected = chooseInquiryPackage(day, item, model);

    if (selected !== day) onChange(selected);
  }

  function setAddon(addonId: string, quantity: number) {
    const addons: PackageAddonChoice[] = (choice.packageAddons ?? []).filter(
      (addon) => addon.addonId !== addonId,
    );

    if (quantity) addons.push({ addonId, quantity });

    update({ packageAddons: addons });
  }

  function updateService(entry: InquirySelections["services"][number]) {
    update({
      services: [...choice.services.filter(({ id }) => id !== entry.id), entry],
    });
  }

  return (
    <div className="choice-editor">
      {issue && (
        <p className="choice-error" role="alert" tabIndex={-1}>
          {issue}
        </p>
      )}
      <fieldset className="choice-group">
        <legend>
          Package <span>Optional</span>
        </legend>
        {(!packageItem || changePackage) && (
          <ListingPicker
            items={available("packages")}
            collection="packages"
            picked={choice.package ? [choice.package] : []}
            onSelect={(item) => pickPackage(item)}
          />
        )}
        {packageItem && pkg ? (
          <SelectionPanel
            name={packageItem.name}
            icon="box"
            description={`${pkg.includedGuests} guests included${pkg.durationMinutes ? ` · ${hoursLabel(pkg.durationMinutes)} included` : ""}`}
            price={organizerListingPrice(packageItem) ?? "Price on request"}
            actions={
              <>
                <Button
                  variant="secondary"
                  onClick={() => setChangePackage(!changePackage)}
                >
                  {changePackage ? "Cancel change" : "Change"}
                </Button>
                <Button variant="link" onClick={() => pickPackage(null)}>
                  Remove package
                </Button>
              </>
            }
          >
            <ChoiceQuantity
              label="Additional guests"
              description={`${guestRate == null ? "Price on request" : `${moneyLabel(guestRate)} per guest`} · ${normalized.guestCount ?? pkg.includedGuests} guests total`}
              value={additionalGuests(
                normalized.guestCount,
                pkg.includedGuests,
              )}
              max={maxInquiryGuests - pkg.includedGuests}
              amount={
                estimate?.lines.find(
                  ({ source, part }) =>
                    source === "package" && part === "guests",
                )?.amountMinor
              }
              onChange={(quantity) =>
                update({}, String(pkg.includedGuests + quantity))
              }
            />
            {pkg.addons
              .filter(({ unit }) => unit !== "guest")
              .map((addon) => (
                <ChoiceQuantity
                  key={addon.id}
                  label={
                    addon.unit === "hour" ? "Additional hours" : addon.label
                  }
                  description={[
                    `${moneyLabel(addon.priceMinor)}${addon.priceMinor == null ? "" : addon.unit === "hour" ? " per hour" : " each"}`,
                    addon.unit === "hour" &&
                      eventMinutes != null &&
                      `${hoursLabel(eventMinutes)} total`,
                    addon.unit === "hour" &&
                      endTime &&
                      `Ends at ${formatClockTime(endTime)}`,
                    sharedItems &&
                      addon.unit === "item" &&
                      "Added to Day 1 only",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  value={
                    choice.packageAddons?.find(
                      ({ addonId }) => addonId === addon.id,
                    )?.quantity ?? 0
                  }
                  max={MAX_PACKAGE_ADDON_QUANTITY}
                  amount={
                    estimate?.lines.find(({ addonId }) => addonId === addon.id)
                      ?.amountMinor
                  }
                  onChange={(quantity) => setAddon(addon.id, quantity)}
                />
              ))}
            {choice.packageAddons
              ?.filter(
                ({ addonId }) =>
                  !pkg.addons.some(
                    ({ id, unit }) => id === addonId && unit !== "guest",
                  ),
              )
              .map(({ addonId, quantity }) => (
                <div className="choice-quantity" key={addonId}>
                  <div>
                    <strong>No longer available</strong>
                    <small>Quantity: {quantity}</small>
                  </div>
                  <Button
                    variant="secondary"
                    aria-label="Remove unavailable add-on"
                    onClick={() => setAddon(addonId, 0)}
                  >
                    Remove
                  </Button>
                </div>
              ))}
            <p className="choice-hint">
              These extras cover the package
              {pkg.venueId ? " and its venue" : ""}. Each service has its own
              guests and hours.
            </p>
          </SelectionPanel>
        ) : (
          <>
            {choice.package && (
              <Button variant="plain" onClick={() => pickPackage(null)}>
                Remove unavailable package
              </Button>
            )}
            <FormField label="Guests">
              {(field) => (
                <Input
                  {...field}
                  type="number"
                  step={1}
                  min={1}
                  max={maxInquiryGuests}
                  value={day.guestCount}
                  onChange={(event) => update({}, event.currentTarget.value)}
                />
              )}
            </FormField>
          </>
        )}
      </fieldset>
      <fieldset className="choice-group">
        <legend>
          Venue <span>Optional</span>
        </legend>
        {pkg?.venueId && (
          <div className="choice-venue-mode">
            <label>
              <Input
                type="radio"
                variant="plain"
                name={venueMode}
                checked={!chooseSeparate}
                onChange={() =>
                  update({
                    chooseVenue: false,
                    venue: undefined,
                    venueHours: undefined,
                  })
                }
              />
              <span>
                Use the package’s venue
                <small>
                  {keptVenue?.name ?? "Included venue"} · Included in your
                  package
                </small>
              </span>
            </label>
            <label>
              <Input
                type="radio"
                variant="plain"
                name={venueMode}
                checked={Boolean(chooseSeparate)}
                onChange={() => update({ chooseVenue: true })}
              />
              <span>
                Choose my own venue
                <small>Charged separately, with its own hours.</small>
              </span>
            </label>
          </div>
        )}
        {(!pkg?.venueId || chooseSeparate) && (
          <ListingPicker
            items={available("venues")}
            collection="venues"
            picked={choice.venue ? [choice.venue] : []}
            onSelect={(item) => {
              const own = isSeparateVenue(item.id, pkg);
              update({
                chooseVenue: own,
                venue: own ? inquiryListingChoice(item) : undefined,
                venueHours: undefined,
              });
            }}
          />
        )}
        {separate && venueItem && (
          <SelectionPanel
            name={venueItem.name}
            icon="location"
            description={
              venueItem.includedMinutes != null
                ? `${hoursLabel(venueItem.includedMinutes)} included`
                : undefined
            }
            price={organizerListingPrice(venueItem) ?? "Price on request"}
            actions={
              <Button
                variant="link"
                onClick={() =>
                  update({
                    chooseVenue: false,
                    venue: undefined,
                    venueHours: undefined,
                  })
                }
              >
                Remove venue
              </Button>
            }
          >
            {venueItem.includedMinutes != null && (
              <FormField
                label="Hours at this venue"
                description={
                  overtime
                    ? `${venueItem.includedMinutes / 60} included + ${overtime.quantity} overtime ${overtime.quantity === 1 ? "hour" : "hours"} · ${moneyLabel(overtime.unitRateMinor)}${overtime.unitRateMinor == null ? "" : " each"}`
                    : pkg && choice.venueHours === undefined
                      ? "Filled in from your event hours."
                      : undefined
                }
              >
                {(field) => (
                  <Input
                    {...field}
                    type="number"
                    step="any"
                    min={1 / 60}
                    max={MAX_VENUE_MINUTES / 60}
                    value={
                      choice.venueHours ??
                      (normalized.venueMinutes == null
                        ? ""
                        : normalized.venueMinutes / 60)
                    }
                    onChange={(event) =>
                      update({ venueHours: event.currentTarget.value })
                    }
                  />
                )}
              </FormField>
            )}
            {pkg?.venueId && (
              <p className="choice-hint">{venueChangeMessage}</p>
            )}
          </SelectionPanel>
        )}
        {choice.venue && !venueItem && separate && (
          <Button
            variant="plain"
            onClick={() =>
              update({
                chooseVenue: false,
                venue: undefined,
                venueHours: undefined,
              })
            }
          >
            Remove unavailable venue
          </Button>
        )}
        <CapacityWarning venue={actualVenue} guests={normalized.guestCount} />
      </fieldset>
      <fieldset className="choice-group">
        <legend>
          Services <span>Optional</span>
        </legend>
        {model.services.some(({ item }) => includesService(pkg, item.id)) && (
          <p className="choice-section-note">Included in your package</p>
        )}
        {model.services
          .filter(({ item }) => includesService(pkg, item.id))
          .map((service) => (
            <ServicePanel
              key={service.item.id}
              service={service}
              model={model}
              onChange={updateService}
            />
          ))}
        <ListingPicker
          items={available("services").filter(
            ({ id }) => !includesService(pkg, id),
          )}
          collection="services"
          picked={choice.services}
          limit={model.serviceEntries.length >= MAX_BOOKING_ADDON_SERVICES}
          onSelect={(item, checked) => {
            if (checked) updateService(inquiryListingChoice(item));
            else
              update({
                services: choice.services.filter(({ id }) => id !== item.id),
              });
          }}
        />
        {model.services
          .filter(({ item }) => !includesService(pkg, item.id))
          .map((service) => (
            <ServicePanel
              key={service.item.id}
              service={service}
              model={model}
              onChange={updateService}
            />
          ))}
        {choice.services
          .filter(({ id }) => !findListing(items, "services", id))
          .map((service) => (
            <Button
              key={service.id}
              variant="plain"
              onClick={() =>
                update({
                  services: choice.services.filter(
                    ({ id }) => id !== service.id,
                  ),
                })
              }
            >
              Remove unavailable {service.name}
            </Button>
          ))}
      </fieldset>
    </div>
  );
}
