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
  packageEventMinutes,
  packageServiceTimeError,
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
  VenueArrangementFields,
  VenueArrangementSummary,
} from "./VenueArrangementFields";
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
        <div className="choice-tools">
          <Button
            variant="plain"
            icon="eye"
            className="choice-view"
            aria-label={["View " + item.name, description, price]
              .filter(Boolean)
              .join(", ")}
            title={"View " + item.name}
            aria-pressed={activeId === item.id}
            onClick={() => onPreview?.(item)}
          />
          {actions}
        </div>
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
      Choose another venue or No venue.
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

function RemoveChoice({
  label,
  onRemove,
}: {
  label: string;
  onRemove: () => void;
}) {
  return (
    <Button
      variant="plain"
      className="choice-remove"
      icon="trash"
      title={label}
      aria-label={label}
      onClick={onRemove}
    />
  );
}

// These inputs preserve blank, fractional and out-of-range drafts for validation.
function ChoiceNumber({
  label,
  subject,
  description,
  error,
  min,
  max,
  value,
  onChange,
  hours,
}: {
  label: string;
  subject?: string;
  description?: string;
  error?: string;
  min: number;
  max: number;
  value: string | number;
  onChange: (value: string) => void;
  hours?: boolean;
}) {
  const unit = hours ? "hour" : "guest";
  const target = subject ? " for " + subject : hours ? " at this venue" : "";
  const amount = Number(value);

  const adjust = (delta: number) =>
    onChange(
      String(Math.max(min, Math.min(max, Number((amount + delta).toFixed(6))))),
    );

  return (
    <div className="choice-number">
      <Button
        variant="plain"
        icon="minus"
        aria-label={`Subtract one ${unit}${target}`}
        disabled={amount <= min}
        onClick={() => adjust(-1)}
      />
      <FormField
        label={
          <>
            {label}
            {subject && <span className="sr-only"> for {subject}</span>}
          </>
        }
        description={description}
        error={error}
      >
        {(field) => (
          <Input
            {...field}
            variant="plain"
            type="number"
            step={hours ? "any" : 1}
            min={min}
            max={max}
            value={value}
            onChange={(event) => onChange(event.currentTarget.value)}
          />
        )}
      </FormField>
      <Button
        variant="plain"
        icon="plus"
        aria-label={`Add one ${unit}${target}`}
        disabled={amount >= max}
        onClick={() => adjust(1)}
      />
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
  const { item, entry, terms, addons, packageRow } = service;
  const panel = useId();
  const { pkg, estimate, normalized } = model;
  const included = includesService(pkg, item.id);
  const packageService = Boolean(packageRow);

  const pax = normalized.services.find(
    ({ serviceId }) => serviceId === item.id,
  )?.requestedPax;

  const guestField = chargesPerGuest(terms);
  const hourField =
    (terms.pricingMode === "base_excess" && terms.includedMinutes !== null) ||
    (terms.pricingMode === "rate" && terms.rateUnit === "hour");
  const extraGuests = packageService && terms.includedPax !== null;
  const extraHours = packageService || terms.pricingMode === "base_excess";
  const basePax = terms.includedPax ?? 0;
  const baseHours = (terms.includedMinutes ?? 0) / 60;
  const eventMinutes =
    pkg && packageService
      ? packageEventMinutes(pkg, normalized.packageAddons)
      : null;
  const maxHours = Math.max(
    0,
    Math.min(
      MAX_BOOKING_ADDON_HOURS - (extraHours ? baseHours : 0),
      (eventMinutes === null ? Infinity : eventMinutes / 60) -
        (extraHours ? baseHours : 0),
    ),
  );
  const timeError = packageServiceTimeError(
    eventMinutes,
    entry.requestedHours ? Number(entry.requestedHours) : null,
  );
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
    timeError ??
    (entry.requestedHours &&
    (Number(entry.requestedHours) < (extraHours ? baseHours : 0) ||
      Number(entry.requestedHours) > MAX_BOOKING_ADDON_HOURS)
      ? "Enter valid hours for this service."
      : undefined);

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
    terms.pricingMode === "fixed" && !packageService ? "Fixed price" : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const [expanded, setExpanded] = useState(
    !included ||
      model.services[0]?.item.id === item.id ||
      moreGuests > 0 ||
      !!entry.notes ||
      !!entry.requestedHours ||
      !!entry.requestedPax ||
      !!entry.addonQuantities?.length,
  );
  const open = expanded || !!guestError || !!hourError;
  const showGuests =
    guestField && (!packageService || terms.packageTerms?.allowExtraGuests);
  const showHours =
    hourField && (!packageService || terms.packageTerms?.allowExtraHours);
  const summary = [
    base,
    !open && entry.requestedPax && `${entry.requestedPax} guests total`,
    !open &&
      entry.requestedHours &&
      `${hoursLabel(Number(entry.requestedHours) * 60)} total`,
    !open && entry.notes && "Note added",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <SelectionPanel
      item={item}
      onPreview={onPreview}
      activeId={activeId}
      actions={
        <>
          <Button
            variant="plain"
            icon="edit"
            title={"Edit " + item.name}
            aria-label={"Edit " + item.name}
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => setExpanded(!open)}
          />
          {onRemove && (
            <RemoveChoice label={"Remove " + item.name} onRemove={onRemove} />
          )}
        </>
      }
      icon="spark"
      description={summary}
      price={included ? "Included" : moneyLabel(price?.amountMinor ?? null)}
    >
      <div className="choice-service-edit" id={panel} hidden={!open}>
        <div className="choice-service-fields">
          {showGuests && (
            <ChoiceNumber
              label={extraGuests ? "Additional guests" : "Guests"}
              subject={item.name}
              description={
                terms.extraPaxRateMinor != null
                  ? `${moneyLabel(terms.extraPaxRateMinor)} per additional guest`
                  : undefined
              }
              error={guestError || undefined}
              min={extraGuests ? 0 : 1}
              max={maxInquiryGuests}
              value={
                extraGuests
                  ? Number(entry.requestedPax ?? basePax) - basePax
                  : (entry.requestedPax ?? pax ?? "")
              }
              onChange={(value) =>
                onChange({
                  ...entry,
                  requestedPax:
                    extraGuests && value
                      ? Number(value) === 0
                        ? undefined
                        : String(basePax + Number(value))
                      : value || undefined,
                })
              }
            />
          )}
          {showHours && (
            <ChoiceNumber
              label={extraHours ? "Additional hours" : "Hours"}
              subject={item.name}
              description={
                terms.extraHourRateMinor != null
                  ? `${moneyLabel(terms.extraHourRateMinor)} per additional hour`
                  : undefined
              }
              error={hourError}
              hours
              min={0}
              max={packageService ? maxHours : MAX_BOOKING_ADDON_HOURS}
              value={
                extraHours
                  ? Number(
                      (
                        Number(entry.requestedHours ?? baseHours) - baseHours
                      ).toFixed(6),
                    )
                  : (entry.requestedHours ?? "")
              }
              onChange={(value) =>
                onChange({
                  ...entry,
                  requestedHours:
                    extraHours && value
                      ? Number(value) === 0
                        ? undefined
                        : String(baseHours + Number(value))
                      : value || undefined,
                })
              }
            />
          )}
          {!showHours && timeError && (
            <div>
              <p role="alert">{timeError}</p>
              <Button
                variant="secondary"
                onClick={() =>
                  onChange({ ...entry, requestedHours: undefined })
                }
              >
                Reset service hours
              </Button>
            </div>
          )}
          <BookingNoteField
            iconOnly
            rows={2}
            label={`Notes for ${item.name} (optional)`}
            subject={item.name}
            maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
            placeholder="Add a note for this service…"
            value={entry.notes ?? ""}
            onChange={(notes) => onChange({ ...entry, notes })}
          />
        </div>
        {addons
          .filter((addon) => addon.unit === "item")
          .map((addon) => (
            <ChoiceQuantity
              key={addon.id}
              label={`${item.name}: ${addon.label}`}
              description={`${moneyLabel(addon.priceMinor)} per item`}
              value={
                entry.addonQuantities?.find(
                  (choice) => choice.addonId === addon.id,
                )?.quantity ?? 0
              }
              max={MAX_PACKAGE_ADDON_QUANTITY}
              amount={
                estimate?.lines.find(
                  (line) =>
                    line.source === "service" &&
                    line.sourceId === item.id &&
                    line.addonId === addon.id,
                )?.amountMinor
              }
              onChange={(quantity) =>
                onChange({
                  ...entry,
                  addonQuantities: [
                    ...(entry.addonQuantities ?? []).filter(
                      (choice) => choice.addonId !== addon.id,
                    ),
                    ...(quantity ? [{ addonId: addon.id, quantity }] : []),
                  ],
                })
              }
            />
          ))}
        {(entry.addonQuantities ?? [])
          .filter(
            ({ addonId }) =>
              !addons.some(
                (addon) => addon.id === addonId && addon.unit === "item",
              ),
          )
          .map(({ addonId }) => (
            <div key={addonId} className="choice-warning" role="alert">
              An add-on for {item.name} is no longer available.{" "}
              <Button
                variant="plain"
                onClick={() =>
                  onChange({
                    ...entry,
                    addonQuantities: entry.addonQuantities?.filter(
                      (choice) => choice.addonId !== addonId,
                    ),
                  })
                }
              >
                Remove unavailable add-on
              </Button>
            </div>
          ))}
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
                (!packageService || terms.packageTerms?.allowExtraGuests) && (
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
      </div>
    </SelectionPanel>
  );
}

export function BookingWizardChoices({
  activeId,
  onPreview,
  onClosePreview,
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
  onClosePreview?: () => void;
  sharedItems?: boolean;
  endTime?: string;
} & PreviewProps) {
  const venueMode = useId();
  const [changePackage, setChangePackage] = useState(false);
  const [changeVenue, setChangeVenue] = useState(false);
  const [capacityMessage, setCapacityMessage] = useState("");
  const [addService, setAddService] = useState(false);
  const choice = day.selections;
  const { pkg, packageItem, venueItem, normalized, estimate } = model;
  const eventMinutes = pkg
    ? packageEventMinutes(pkg, normalized.packageAddons)
    : null;
  const venueIds =
    (
      packageItem as
        (StorefrontListing & { packageVenueIds?: string[] }) | undefined
    )?.packageVenueIds ?? (pkg?.venueId ? [pkg.venueId] : []);
  const requiredGuests = Math.max(
    Number(day.guestCount) || 0,
    pkg?.includedGuests ?? 0,
  );

  const fits = (item: StorefrontListing) =>
    item.maxGuests != null && item.maxGuests >= requiredGuests;

  const includedVenues = items.filter(
    (item) => item.collection === "venues" && venueIds.includes(item.id),
  );

  const separate = !!venueItem && !venueIds.includes(venueItem.id);
  const actualVenue = venueItem;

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
    const selections = {
      ...choice,
      ...changes,
      ...("venueKind" in changes ? { venueDefaulted: undefined } : {}),
    };

    const selected =
      selections.venue &&
      items.find(
        (item) =>
          item.collection === "venues" && item.id === selections.venue?.id,
      );

    const required = Math.max(
      Number(guestCount) || 0,
      pkg?.includedGuests ?? 0,
    );
    setCapacityMessage("");

    if (selected?.maxGuests != null && selected.maxGuests < required) {
      setCapacityMessage(
        `${selected.name} fits ${selected.maxGuests} guests. Your guest count was kept. Choose a larger venue or No venue.`,
      );
      selections.venue = undefined;
      selections.venueDefaulted = undefined;
      selections.chooseVenue = false;
      setChangeVenue(true);
      selections.venueHours = undefined;
      selections.venueKind = items
        .filter(
          (item) =>
            item.collection === "venues" &&
            (!pkg || venueIds.includes(item.id)),
        )
        .some((item) => item.maxGuests != null && item.maxGuests >= required)
        ? undefined
        : "none";
    }

    onChange({ ...day, guestCount, selections });
  }

  function pickPackage(item: StorefrontListing | null) {
    setChangePackage(false);
    setChangeVenue(false);

    const selected = chooseInquiryPackage(day, item, model, items);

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
      services: choice.services.some(({ id }) => id === entry.id)
        ? choice.services.map((saved) =>
            saved.id === entry.id ? entry : saved,
          )
        : [...choice.services, entry],
    });
  }

  return (
    <div className="choice-editor">
      <ChoiceNumber
        label="Expected guests"
        min={1}
        max={maxInquiryGuests}
        value={day.guestCount}
        onChange={(value) => update({}, value)}
      />

      {capacityMessage && (
        <p role="status" className="choice-hint">
          {capacityMessage}
        </p>
      )}
      {!issue &&
        !choice.package &&
        !choice.venue &&
        !choice.services.length && (
          <p className="choice-hint">
            Choose at least one package, venue or service.
          </p>
        )}
      {issue && (
        <p className="choice-error" role="alert" tabIndex={-1}>
          {issue}
        </p>
      )}
      <fieldset className="choice-group">
        <legend>
          Package{" "}
          {packageItem || changePackage ? (
            <Button
              variant="plain"
              icon={changePackage ? "close" : "swap"}
              aria-label={
                packageItem ? "Change package" : "Close package choices"
              }
              title={changePackage ? "Close package choices" : "Change package"}
              aria-expanded={changePackage}
              onClick={() => {
                if (changePackage) onClosePreview?.();

                setChangePackage(!changePackage);
              }}
            />
          ) : (
            <span>Optional</span>
          )}
        </legend>
        {!packageItem && !changePackage && (
          <Button
            className="choice-empty"
            variant="plain"
            icon="box"
            onClick={() => setChangePackage(true)}
          >
            Choose a package
            <Icon name="plus" size={17} />
          </Button>
        )}
        {changePackage && (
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
              <RemoveChoice
                label="Remove package"
                onRemove={() => pickPackage(null)}
              />
            }
          >
            <ChoiceQuantity
              label="Additional guests"
              description={`${guestRate == null ? "Price on request" : `${moneyLabel(guestRate)} per guest`} · ${normalized.guestCount ?? pkg.includedGuests} guests total`}
              value={additionalGuests(
                normalized.guestCount,
                pkg.includedGuests,
              )}
              max={Math.max(
                0,
                Math.min(
                  maxInquiryGuests,
                  actualVenue?.maxGuests ?? maxInquiryGuests,
                ) - pkg.includedGuests,
              )}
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
            {normalized.guestCount != null &&
              normalized.guestCount !== pkg.includedGuests && (
                <p className="choice-hint" role="status">
                  {normalized.guestCount < pkg.includedGuests
                    ? `${pkg.includedGuests} guests included. The full package price applies.`
                    : `${pkg.includedGuests} included · ${additionalGuests(normalized.guestCount, pkg.includedGuests)} extra × ${moneyLabel(guestRate ?? null)} = ${moneyLabel(estimate?.lines.find(({ source, part }) => source === "package" && part === "guests")?.amountMinor ?? null)}`}
                </p>
              )}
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
          </>
        )}
      </fieldset>
      <fieldset className="choice-group">
        <legend>
          Venue{" "}
          {actualVenue || changeVenue ? (
            <Button
              variant="plain"
              icon={changeVenue ? "close" : "swap"}
              aria-label={actualVenue ? "Change venue" : "Close venue choices"}
              title={changeVenue ? "Close venue choices" : "Change venue"}
              aria-expanded={changeVenue}
              onClick={() => {
                if (changeVenue) onClosePreview?.();

                setChangeVenue(!changeVenue);
              }}
            />
          ) : (
            <span>Optional</span>
          )}
        </legend>
        {actualVenue && !separate && (
          <SelectionPanel
            item={actualVenue}
            onPreview={onPreview}
            activeId={activeId}
            icon="location"
            price="Included"
            description={[
              actualVenue.location,
              actualVenue.maxGuests ? actualVenue.maxGuests + " guests" : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        )}
        {!actualVenue && !changeVenue && (
          <Button
            className="choice-empty"
            variant="plain"
            icon="location"
            onClick={() => setChangeVenue(true)}
          >
            {choice.venueKind === "customer_provided" ||
            choice.venueKind === "help_requested"
              ? "Change venue arrangement"
              : "Choose a venue"}
            <Icon name="plus" size={17} />
          </Button>
        )}
        {changeVenue && (
          <>
            <div className="choice-venue-mode">
              {includedVenues.map((item) => (
                <label key={item.id}>
                  <Input
                    type="radio"
                    variant="plain"
                    name={venueMode}
                    disabled={!fits(item)}
                    checked={
                      choice.venueKind === "included" &&
                      choice.venue?.id === item.id
                    }
                    onKeyDown={(event) => {
                      if (event.key === " " && choice.venueDefaulted && choice.venueKind === "included" && choice.venue?.id === item.id) {
                        event.preventDefault();

                        if (!event.repeat) {
                          update({ venueKind: "included" });
                          setChangeVenue(false);
                        }
                      }
                    }}
                    onClick={() => {
                      if (choice.venueDefaulted && choice.venueKind === "included" && choice.venue?.id === item.id) {
                        update({ venueKind: "included" });
                        setChangeVenue(false);
                      }
                    }}
                    onChange={() => {
                      update({
                        venueKind: "included",
                        customerVenue: undefined,
                        venue: inquiryListingChoice(item),
                        venueHours: undefined,
                        chooseVenue: false,
                      });
                      setChangeVenue(false);
                    }}
                  />
                  <span>
                    {item.name}
                    <small>
                      {fits(item)
                        ? "Included in your package"
                        : `Capacity ${item.maxGuests}; needs ${requiredGuests} guests`}
                    </small>
                  </span>
                </label>
              ))}
              <label>
                <Input
                  type="radio"
                  variant="plain"
                  name={venueMode}
                  checked={choice.venueKind === "none"}
                  onKeyDown={(event) => {
                    if (event.key === " " && choice.venueDefaulted && choice.venueKind === "none") {
                      event.preventDefault();

                      if (!event.repeat) {
                        update({ venueKind: "none" });
                        setChangeVenue(false);
                      }
                    }
                  }}
                  onClick={() => {
                    if (choice.venueDefaulted && choice.venueKind === "none") {
                      update({ venueKind: "none" });
                      setChangeVenue(false);
                    }
                  }}
                  onChange={() => {
                    update({
                      venueKind: "none",
                      customerVenue: undefined,
                      venue: undefined,
                      venueHours: undefined,
                      chooseVenue: false,
                    });
                    setChangeVenue(false);
                  }}
                />
                <span>
                  No venue
                  <small>No venue fee; package price remains unchanged.</small>
                </span>
              </label>
              {(
                [
                  ["customer_provided", "I have my own venue"],
                  ["help_requested", "I need help finding a venue"],
                ] as const
              ).map(([kind, label]) => (
                <label key={kind}>
                  <Input
                    type="radio"
                    variant="plain"
                    name={venueMode}
                    checked={choice.venueKind === kind}
                    onChange={() => {
                      update({
                        venueKind: kind,
                        venue: undefined,
                        venueHours: undefined,
                        chooseVenue: false,
                        customerVenue:
                          kind === "customer_provided"
                            ? { name: "", address: "", instructions: "" }
                            : undefined,
                      });
                      setChangeVenue(false);
                    }}
                  />
                  <span>
                    {label}
                    <small>No catalog venue fee.</small>
                  </span>
                </label>
              ))}
              {available("venues")
                .filter((item) => !venueIds.includes(item.id))
                .map((item) => (
                  <label key={item.id}>
                    <Input
                      type="radio"
                      variant="plain"
                      name={venueMode}
                      disabled={!fits(item)}
                      checked={
                        choice.venueKind === "separate" &&
                        choice.venue?.id === item.id
                      }
                      onChange={() => {
                        update({
                          venueKind: "separate",
                          customerVenue: undefined,
                          venue: inquiryListingChoice(item),
                          venueHours: undefined,
                          chooseVenue: true,
                        });
                        setChangeVenue(false);
                      }}
                    />
                    <span>
                      {item.name}
                      <small>
                        {fits(item)
                          ? "Charged separately"
                          : `Capacity ${item.maxGuests}; needs ${requiredGuests} guests`}
                      </small>
                    </span>
                  </label>
                ))}
            </div>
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
              <RemoveChoice
                label="Remove venue"
                onRemove={() => {
                  setChangeVenue(false);
                  update({
                    chooseVenue: false,
                    venueKind: "none",
                    venue: undefined,
                    venueHours: undefined,
                  });
                }}
              />
            }
          >
            {venueItem.includedMinutes != null && (
              <ChoiceNumber
                hours
                label="Hours at this venue"
                description={
                  overtime
                    ? `${venueItem.includedMinutes / 60} included + ${overtime.quantity} overtime ${overtime.quantity === 1 ? "hour" : "hours"} · ${moneyLabel(overtime.unitRateMinor)}${overtime.unitRateMinor == null ? "" : " each"}`
                    : pkg && choice.venueHours === undefined
                      ? "Filled in from your event hours."
                      : undefined
                }
                min={1 / 60}
                max={MAX_VENUE_MINUTES / 60}
                value={
                  choice.venueHours ??
                  (normalized.venueMinutes == null
                    ? ""
                    : normalized.venueMinutes / 60)
                }
                onChange={(value) => update({ venueHours: value })}
              />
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
                venueKind: "none",
                venue: undefined,
                venueHours: undefined,
              })
            }
          >
            Remove unavailable venue
          </Button>
        )}
        <VenueArrangementSummary kind={choice.venueKind} />
        {choice.venueKind === "customer_provided" && (
          <VenueArrangementFields
            value={
              choice.customerVenue ?? {
                name: "",
                address: "",
                instructions: "",
              }
            }
            validate={Boolean(issue)}
            onChange={(customerVenue) => update({ customerVenue })}
          />
        )}
        {choice.venueKind === "none" && <p role="status">No venue selected.</p>}
        {!choice.venueKind && packageItem && (
          <p role="status">
            Choose a venue that fits the expected guests, or No venue. A venue
            that no longer fits is cleared.
          </p>
        )}
        <CapacityWarning venue={actualVenue} guests={normalized.guestCount} />
      </fieldset>
      <fieldset className="choice-group">
        <legend>
          Services{" "}
          {!model.services.length && !addService ? (
            <span>Optional</span>
          ) : (
            <Button
              variant="plain"
              icon={addService ? "close" : "plus"}
              aria-expanded={addService}
              onClick={() => {
                if (addService) onClosePreview?.();

                setAddService(!addService);
              }}
            >
              {addService ? "Done" : "Add service"}
            </Button>
          )}
        </legend>
        {!model.services.length && !addService && (
          <Button
            className="choice-empty"
            variant="plain"
            icon="spark"
            onClick={() => setAddService(true)}
          >
            Add service
            <Icon name="plus" size={17} />
          </Button>
        )}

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
        {(packageItem?.packageServices ?? [])
          .filter((row) => (row.addPriceMinor ?? 0) > 0)
          .filter(
            (row) => !choice.services.some(({ id }) => id === row.serviceId),
          )
          .map((row) => (
            <Button
              key={row.serviceId}
              variant="secondary"
              icon="plus"
              disabled={
                model.serviceEntries.length >= MAX_BOOKING_ADDON_SERVICES
              }
              onClick={() =>
                updateService({ id: row.serviceId, name: row.name })
              }
            >
              Add {row.name} · {moneyLabel(row.addPriceMinor ?? 0)}
            </Button>
          ))}
        {addService && (
          <ListingPicker
            onPreview={onPreview}
            items={available("services").filter(
              ({ id }) =>
                !packageItem?.packageServices?.some(
                  (row) => row.serviceId === id,
                ) && !includesService(pkg, id),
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
          .filter(
            ({ id }) =>
              !findListing(items, "services", id) &&
              !packageItem?.packageServices?.some(
                (row) => row.serviceId === id,
              ),
          )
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
