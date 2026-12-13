import { useId, useState } from "react";
import {
  Button,
  CatalogThumbnail,
  FormField,
  Icon,
  Input,
  SearchField,
  Tabs,
  type IconName,
} from "@event-management/ui";
import { catalogCollections } from "@event-management/contracts/organizer-catalog";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_EVENT_TYPE_LENGTH,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import type { StorefrontListing } from "../../lib/data/salikha/storefront";
import {
  inquiryChoices,
  inquiryCollections,
  type InquiryCollection,
  type InquirySelections,
  type InquiryValidationErrors,
} from "../../lib/services/salikha/storefront-intent";
import {
  capacityLabel,
  organizerListingPrice,
} from "../../lib/utils/catalog/organizer-catalog";

const categoryInfo: Record<
  InquiryCollection,
  { description: string; icon: IconName }
> = {
  packages: {
    description: "Find a package for your celebration.",
    icon: "box",
  },
  venues: {
    description: "Explore spaces by location and size.",
    icon: "location",
  },
  services: {
    description: "Browse individual services for your event.",
    icon: "spark",
  },
};

function artwork(item?: StorefrontListing) {
  return item?.imageUrl ? catalogMediaSrc(item.imageUrl) : undefined;
}

export function InquiryCategoryCards({
  items,
  onChoose,
}: {
  items: readonly StorefrontListing[];
  onChoose: (collection: InquiryCollection) => void;
}) {
  const descriptionId = useId();

  return (
    <div className="salikha-inquiry-categories">
      {inquiryCollections.map((collection) => {
        const { icon, description } = categoryInfo[collection];

        const image = artwork(
          items.find((item) => item.collection === collection && item.imageUrl),
        );

        return (
          <Button
            variant="plain"
            key={collection}
            className="salikha-inquiry-category"
            aria-label={catalogCollections[collection]}
            aria-describedby={`${descriptionId}-${collection}`}
            onClick={() => onChoose(collection)}
          >
            <span className="salikha-inquiry-category-art" aria-hidden="true">
              {image ? (
                <CatalogThumbnail src={image} />
              ) : (
                <Icon name={icon} size={32} />
              )}
            </span>
            <span className="salikha-inquiry-category-copy">
              <strong>
                <Icon name={icon} size={19} />
                {catalogCollections[collection]}
                <Icon name="arrow" size={16} />
              </strong>
              <span id={`${descriptionId}-${collection}`}>{description}</span>
            </span>
          </Button>
        );
      })}
    </div>
  );
}

export function InquiryOffering({
  item,
  listing,
  collection,
  description = false,
}: {
  item: { name: string };
  listing?: StorefrontListing;
  collection: InquiryCollection;
  description?: boolean;
}) {
  const image = artwork(listing);
  const price = listing && organizerListingPrice(listing);
  const details =
    listing &&
    [listing.location, capacityLabel(listing.maxGuests ?? null)]
      .filter(Boolean)
      .join(" · ");

  return (
    <>
      <span className="salikha-inquiry-offering-art" aria-hidden="true">
        {image ? (
          <CatalogThumbnail src={image} />
        ) : (
          <Icon name={categoryInfo[collection].icon} />
        )}
      </span>
      <span className="salikha-inquiry-offering-copy">
        <strong>{item.name}</strong>
        {details && <span>{details}</span>}
        {description && listing?.description && (
          <span className="salikha-inquiry-offering-description">
            {listing.description}
          </span>
        )}
        <span className="salikha-inquiry-offering-price">
          {price ?? "Price on request"}
        </span>
      </span>
    </>
  );
}

export function StorefrontInquirySelections({
  items,
  selections,
  collections,
  primary = false,
  replacingService = false,
  onSelect,
  onCustomService,
}: {
  items: readonly StorefrontListing[];
  selections: InquirySelections;
  collections: readonly InquiryCollection[];
  primary?: boolean;
  replacingService?: boolean;
  onSelect: (item: StorefrontListing) => void;
  onCustomService?: () => void;
}) {
  const [active, setActive] = useState<InquiryCollection>();
  const [search, setSearch] = useState("");
  const collection =
    active && collections.includes(active) ? active : collections[0];
  const label = catalogCollections[collection];
  const searchQuery = search.trim().toLowerCase();

  const available = items.filter((item) => item.collection === collection);

  const results = available.filter((item) =>
    [item.name, item.description, item.location].some((value) =>
      value?.toLowerCase().includes(searchQuery),
    ),
  );

  const selected = inquiryChoices(selections, collection);
  const atServiceLimit =
    collection === "services" &&
    !replacingService &&
    selections.services.length >= MAX_BOOKING_ADDON_SERVICES;

  return (
    <section aria-label="Organizer catalog" className="salikha-inquiry-picker">
      {collections.length > 1 && (
        <Tabs
          aria-label="Additional categories"
          variant="segmented"
          items={collections.map((value) => {
            const count = inquiryChoices(selections, value).length;

            return {
              value,
              label: count
                ? `${catalogCollections[value]} (${count})`
                : catalogCollections[value],
            };
          })}
          active={collection}
          onChange={(value) => {
            setActive(collections.find((category) => category === value));
            setSearch("");
          }}
        />
      )}
      <div className="salikha-inquiry-search">
        <SearchField
          type="search"
          placeholder={`Search ${label.toLowerCase()}`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {atServiceLimit && (
        <p className="salikha-note" role="status">
          Remove a service before adding another. You can request up to{" "}
          {MAX_BOOKING_ADDON_SERVICES}.
        </p>
      )}
      {results.length ? (
        <ul className="salikha-inquiry-catalog-cards">
          {results.map((item) => {
            const picked = selected.some(({ id }) => id === item.id);

            const action = primary
              ? "Select"
              : picked
                ? "Remove"
                : collection !== "services" && selected.length
                  ? "Replace"
                  : "Add";

            return (
              <li key={item.id}>
                <Button
                  variant="plain"
                  className="salikha-inquiry-offering"
                  aria-label={`${action} ${item.name}`}
                  aria-pressed={picked}
                  onClick={() => onSelect(item)}
                  disabled={atServiceLimit && !picked}
                >
                  <InquiryOffering
                    item={item}
                    listing={item}
                    collection={collection}
                    description
                  />
                  <span className="salikha-inquiry-offering-state">
                    {picked && <span>Selected</span>}
                    <Icon
                      name={picked ? "check" : primary ? "chevron" : "plus"}
                      size={17}
                    />
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="salikha-inquiry-empty" role="status">
          {searchQuery
            ? `No ${label.toLowerCase()} match your search.`
            : `No ${label.toLowerCase()} listed yet.`}
        </p>
      )}
      {collection === "services" && onCustomService && (
        <Button
          variant="secondary"
          icon="plus"
          disabled={atServiceLimit}
          onClick={onCustomService}
        >
          Add custom service
        </Button>
      )}
    </section>
  );
}

export function InquirySelectionSummary({
  selections,
  heading = "Your selections",
  protectedService,
  errors,
  onChange,
}: {
  selections: InquirySelections;
  heading?: string;
  protectedService?: string;
  errors?: InquiryValidationErrors;
  onChange?: (selections: InquirySelections) => void;
}) {
  const { package: pkg, venue, services } = selections;
  const headerId = useId();

  function updateService(
    id: string,
    changes: Partial<
      Pick<
        InquirySelections["services"][number],
        "name" | "notes" | "requestedHours"
      >
    >,
  ) {
    onChange?.({
      ...selections,
      services: services.map((service) =>
        service.id === id ? { ...service, ...changes } : service,
      ),
    });
  }

  return (
    <section className="salikha-inquiry-selections" aria-labelledby={headerId}>
      <h3 id={headerId}>{heading}</h3>
      {!pkg && !venue && !services.length ? (
        <p className="salikha-note">
          {onChange
            ? "Add something from the catalog or continue with a custom request."
            : "This is a custom request."}
        </p>
      ) : (
        <ul>
          {pkg && (
            <li>
              <span className="salikha-inquiry-kind">Package</span>
              <strong>{pkg.name}</strong>
              {onChange && (
                <Remove
                  name={pkg.name}
                  onClick={() =>
                    onChange({ ...selections, package: undefined })
                  }
                />
              )}
            </li>
          )}
          {venue && (
            <li>
              <span className="salikha-inquiry-kind">Venue</span>
              <strong>{venue.name}</strong>
              {onChange && (
                <Remove
                  name={venue.name}
                  onClick={() => onChange({ ...selections, venue: undefined })}
                />
              )}
            </li>
          )}
          {services.map(({ id, name, custom, requestedHours, notes }) => (
            <li key={id}>
              <span className="salikha-inquiry-kind">Service</span>
              <div>
                {custom && onChange ? (
                  <FormField
                    label="Custom service name"
                    htmlFor={`customName-${id}`}
                    error={errors?.[`customName-${id}`]}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        required
                        name={`customName-${id}`}
                        value={name}
                        maxLength={MAX_EVENT_TYPE_LENGTH}
                        onChange={(event) =>
                          updateService(id, { name: event.target.value })
                        }
                      />
                    )}
                  </FormField>
                ) : (
                  <strong>{name}</strong>
                )}
                {onChange ? (
                  <>
                    <FormField
                      label={
                        <>
                          Requested hours
                          <span className="sr-only">
                            {" "}
                            for {name.trim() || "custom service"}
                          </span>{" "}
                          (optional)
                        </>
                      }
                      error={errors?.[`requestedHours-${id}`]}
                    >
                      {(props) => (
                        <Input
                          {...props}
                          name={`requestedHours-${id}`}
                          autoComplete="off"
                          type="number"
                          min={custom ? 0 : 1}
                          max={MAX_BOOKING_ADDON_HOURS}
                          step={custom ? "any" : 1}
                          value={requestedHours ?? ""}
                          onChange={(event) =>
                            updateService(id, {
                              requestedHours: event.target.value,
                            })
                          }
                        />
                      )}
                    </FormField>
                    <FormField
                      label={
                        <>
                          Service notes
                          <span className="sr-only">
                            {" "}
                            for {name.trim() || "custom service"}
                          </span>{" "}
                          (optional)
                        </>
                      }
                      error={errors?.[`serviceNotes-${id}`]}
                    >
                      {(props) => (
                        <Input
                          {...props}
                          name={`serviceNotes-${id}`}
                          value={notes ?? ""}
                          maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                          onChange={(event) =>
                            updateService(id, { notes: event.target.value })
                          }
                        />
                      )}
                    </FormField>
                  </>
                ) : (
                  <>
                    {requestedHours && (
                      <span className="salikha-note">{requestedHours} hr</span>
                    )}
                    {notes && <span className="salikha-note">{notes}</span>}
                  </>
                )}
              </div>
              {onChange && protectedService !== id && (
                <Remove
                  name={name.trim() || "custom service"}
                  onClick={() =>
                    onChange({
                      ...selections,
                      services: services.filter((service) => service.id !== id),
                    })
                  }
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Remove({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <Button
      variant="plain"
      icon="close"
      className="salikha-inquiry-remove"
      aria-label={`Remove ${name}`}
      onClick={onClick}
    />
  );
}
