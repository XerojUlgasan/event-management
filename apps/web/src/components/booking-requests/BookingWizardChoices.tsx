import { inquiryListingChoice } from "../../lib/services/salikha/storefront-intent";
import { useId, useState, type ReactNode } from "react";
import {
  Button,
  CatalogThumbnail,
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
import { catalogMediaSrc } from "../../lib/data/catalog/media";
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

type PreviewProps = {
  activeId?: string;
  onPreview?: (item: StorefrontListing) => void;
};

function ListingPicker({
  onPreview,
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
  onPreview?: PreviewProps["onPreview"];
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
          onPreview={
            onPreview
              ? (id) => {
                  const item = findListing(matches, collection, id);

                  if (item) onPreview(item);
                }
              : undefined
          }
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
  item,
  onPreview,
  activeId,
  description,
  icon,
  price,
  actions,
  children,
}: {
  item: StorefrontListing;
  description?: string;
  icon: IconName;
  price: string;
  actions?: ReactNode;
  children?: ReactNode;
} & PreviewProps) {
  return (
    <div className="choice-panel" data-kind={item.collection}>
      <div className="choice-panel-heading">
        <Button
          variant="plain"
          className="choice-inspect-row"
          aria-label={["View " + item.name, description, price]
            .filter(Boolean)
            .join(", ")}
          title={"View " + item.name}
          aria-pressed={activeId === item.id}
          onClick={() => onPreview?.(item)}
        >
          <span className="choice-panel-icon">
            {item.imageUrl ? (
              <CatalogThumbnail src={catalogMediaSrc(item.imageUrl)} />
            ) : (
              <Icon name={icon} size={22} />
            )}
          </span>
          <span className="choice-label">
            <strong>{item.name}</strong>
            {description && <small>{description}</small>}
          </span>
          {price === "Included" ? (
            <span className="choice-included">
              <Icon name="check" size={15} />
              Included
            </span>
          ) : (
            <strong>{price}</strong>
          )}
          <Icon name="eye" size={17} />
        </Button>
        {actions}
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
        {amount || amount === null ? moneyLabel(amount) : null}
      </span>
    </div>
  );
}

function ServicePanel({
  service,
  onPreview,
  activeId,
  onRemove,
  model,
  onChange,
}: {
  service: BookingWizardDay["services"][number];
  onRemove?: () => void;
  model: BookingWizardDay;
  onChange: (entry: InquirySelections["services"][number]) => void;
} & PreviewProps) {
  const { item, entry, terms } = service;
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
      ? dayGuests - effectiveGuests
      : 0;
  const guestError =
    entry.requestedPax &&
    (!/^\d+$/.test(entry.requestedPax) ||
      Number(entry.requestedPax) < (extraGuests ? basePax : 1) ||
      Number(entry.requestedPax) > maxInquiryGuests)
      ? Number(entry.requestedPax) < (extraGuests ? basePax : 1)
        ? extraGuests
          ? `Enter 0 or more additional guests for ${item.name}.`
          : `Enter at least 1 guest for ${item.name}.`
        : `Enter a valid number of guests for ${item.name}.`
      : undefined;
  const hourError =
    entry.requestedHours &&
    (Number(entry.requestedHours) < (extraHours ? baseHours : 0) ||
      Number(entry.requestedHours) > MAX_BOOKING_ADDON_HOURS)
      ? "Enter valid hours for this service."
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
      item={item}
      onPreview={onPreview}
      activeId={activeId}
      actions={
        onRemove && (
          <Button
            variant="plain"
            icon="close"
            className="choice-inspect"
            aria-label={"Remove " + item.name}
            onClick={onRemove}
          />
        )
      }
      icon="spark"
      description={base}
      price={included ? "Included" : moneyLabel(price?.amountMinor ?? null)}
    >
      <details
        className="choice-service-edit"
        open={
          !included ||
          !!guestError ||
          !!hourError ||
          moreGuests > 0 ||
          !!entry.notes ||
          !!entry.requestedHours ||
          !!entry.requestedPax ||
          undefined
        }
      >
        <summary aria-label={"Edit " + item.name}>Edit</summary>
        {(guestField || hourField) && (
          <div className="choice-service-fields">
            {guestField &&
              (!included || terms.packageTerms?.allowExtraGuests) && (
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
                      max={maxInquiryGuests}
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
            {hourField &&
              (!included || terms.packageTerms?.allowExtraHours) && (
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
                      max={MAX_BOOKING_ADDON_HOURS}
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
              {moreGuests > 0 &&
                (!included || terms.packageTerms?.allowExtraGuests) && (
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
      </details>
    </SelectionPanel>
  );
}

export function BookingWizardChoices({
  activeId,
  onPreview,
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
} & PreviewProps) {
  const venueMode = useId();
  const [changePackage, setChangePackage] = useState(false);
  const [changeVenue, setChangeVenue] = useState(false);
  const [addService, setAddService] = useState(false);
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
          Package{" "}
          {packageItem ? (
            <Button
              variant="plain"
              icon="edit"
              aria-label="Change package"
              aria-expanded={changePackage}
              onClick={() => setChangePackage(!changePackage)}
            >
              {changePackage ? "Cancel change" : "Change"}
            </Button>
          ) : (
            <span>Optional</span>
          )}
        </legend>
        {(!packageItem || changePackage) && (
          <ListingPicker
            onPreview={onPreview}
            items={available("packages")}
            collection="packages"
            picked={choice.package ? [choice.package] : []}
            onSelect={(item) => pickPackage(item)}
          />
        )}
        {packageItem && pkg ? (
          <SelectionPanel
            item={packageItem}
            onPreview={onPreview}
            activeId={activeId}
            icon="box"
            description={`${pkg.includedGuests} guests included${pkg.durationMinutes ? ` · ${hoursLabel(pkg.durationMinutes)} included` : ""}`}
            price={moneyLabel(
              packageItem.pricePesos == null
                ? null
                : packageItem.pricePesos * 100,
            )}
            actions={
              changePackage && (
                <Button variant="link" onClick={() => pickPackage(null)}>
                  Remove package
                </Button>
              )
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
            {pkg.addons.some((addon) => addon.unit !== "guest") && (
              <p className="choice-hint">
                These extras cover the package
                {pkg.venueId ? " and its venue" : ""}. Each service has its own
                guests and hours.
              </p>
            )}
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
          Venue{" "}
          {actualVenue ? (
            <Button
              variant="plain"
              icon="edit"
              aria-label="Change venue"
              aria-expanded={changeVenue}
              onClick={() => setChangeVenue(!changeVenue)}
            >
              {changeVenue ? "Done" : "Change"}
            </Button>
          ) : (
            <span>Optional</span>
          )}
        </legend>
        {keptVenue && !separate && (
          <SelectionPanel
            item={keptVenue}
            onPreview={onPreview}
            activeId={activeId}
            icon="location"
            price="Included"
            description={[
              keptVenue.location,
              keptVenue.maxGuests ? keptVenue.maxGuests + " guests" : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        )}
        {(!actualVenue || changeVenue) && (
          <>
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
                onPreview={onPreview}
                items={available("venues")}
                collection="venues"
                picked={choice.venue ? [choice.venue] : []}
                onSelect={(item) => {
                  setChangeVenue(false);
                  const own = isSeparateVenue(item.id, pkg);
                  update({
                    chooseVenue: own,
                    venue: own ? inquiryListingChoice(item) : undefined,
                    venueHours: undefined,
                  });
                }}
              />
            )}
          </>
        )}
        {separate && venueItem && (
          <SelectionPanel
            item={venueItem}
            onPreview={onPreview}
            activeId={activeId}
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
          Services{" "}
          <Button
            variant="plain"
            icon={addService ? "close" : "plus"}
            aria-expanded={addService}
            onClick={() => setAddService(!addService)}
          >
            {addService ? "Done" : "Add service"}
          </Button>
        </legend>

        {model.services
          .filter(({ item }) => includesService(pkg, item.id))
          .map((service) => (
            <ServicePanel
              onPreview={onPreview}
              activeId={activeId}
              key={service.item.id}
              service={service}
              model={model}
              onChange={updateService}
            />
          ))}
        {addService && (
          <ListingPicker
            onPreview={onPreview}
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
        )}
        {model.services
          .filter(({ item }) => !includesService(pkg, item.id))
          .map((service) => (
            <ServicePanel
              onRemove={() =>
                update({
                  services: choice.services.filter(
                    ({ id }) => id !== service.item.id,
                  ),
                })
              }
              onPreview={onPreview}
              activeId={activeId}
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
