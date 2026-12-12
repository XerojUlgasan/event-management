import { useId, useState } from "react";
import {
  Button,
  FormField,
  Icon,
  Input,
  InputGroup,
  Tabs,
} from "@event-management/ui";
import { catalogCollections } from "@event-management/contracts/organizer-catalog";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_EVENT_TYPE_LENGTH,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import type { StorefrontListing } from "../../lib/data/salikha/storefront";
import {
  selectInquiryListing,
  type InquirySelections,
  type InquiryValidationErrors,
} from "../../lib/services/salikha/storefront-intent";
import { CatalogPickerOption } from "../catalog/CatalogPicker";

const collections = ["packages", "services", "venues"] as const;

type Collection = (typeof collections)[number];

export function StorefrontInquirySelections({
  items,
  selections,
  errors,
  initialCollection,
  catalogCards = false,
  onChange,
}: {
  items: readonly StorefrontListing[];
  selections: InquirySelections;
  errors: InquiryValidationErrors;
  initialCollection?: StorefrontListing["collection"];
  catalogCards?: boolean;
  onChange: (selections: InquirySelections) => void;
}) {
  const id = useId();
  const [collection, setCollection] = useState<Collection>(
    initialCollection === "services" || initialCollection === "venues"
      ? initialCollection
      : "packages",
  );
  const [search, setSearch] = useState("");
  const searchQuery = search.trim().toLowerCase();

  const results = items.filter(
    (item) =>
      item.collection === collection &&
      item.name.toLowerCase().includes(searchQuery),
  );

  const tabs = collections.map((value) => ({
    value,
    label: catalogCollections[value],
    id: `${id}-${value}-tab`,
    panelId: `${id}-${value}-panel`,
  }));

  return (
    <>
      <InquirySelectionSummary
        selections={selections}
        errors={errors}
        onChange={onChange}
      />
      <section
        aria-label="Organizer catalog"
        className="salikha-inquiry-picker"
      >
        <Tabs
          role="tablist"
          aria-label="Offering types"
          variant="segmented"
          items={tabs}
          active={collection}
          onChange={(value) => {
            const next = collections.find((candidate) => candidate === value);

            if (next) setCollection(next);

            setSearch("");
          }}
        />
        {tabs.map(({ value, id: tabId, panelId, label }) => (
          <div
            key={value}
            className="salikha-inquiry-catalog-panel"
            role="tabpanel"
            aria-labelledby={tabId}
            id={panelId}
            hidden={collection !== value}
          >
            {collection === value && (
              <>
                <InputGroup leading={<Icon name="search" size={17} />}>
                  <Input
                    variant="plain"
                    aria-label={`Search ${label.toLowerCase()}`}
                    placeholder={`Search ${label.toLowerCase()}…`}
                    type="search"
                    autoComplete="off"
                    name="catalogSearch"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </InputGroup>
                {collection === "services" && (
                  <Button
                    variant="secondary"
                    size="small"
                    icon="plus"
                    disabled={
                      selections.services.length >= MAX_BOOKING_ADDON_SERVICES
                    }
                    onClick={() => {
                      const id = crypto.randomUUID();
                      onChange({
                        ...selections,
                        services: [
                          ...selections.services,
                          { id, name: "", custom: true },
                        ],
                      });
                      window.requestAnimationFrame(() =>
                        document.getElementById(`customName-${id}`)?.focus(),
                      );
                    }}
                  >
                    Add custom service
                  </Button>
                )}
                {results.length > 0 ? (
                  <OfferingList
                    items={results}
                    collection={collection}
                    selections={selections}
                    catalogCards={catalogCards}
                    onChange={onChange}
                  />
                ) : (
                  <p className="salikha-inquiry-empty" role="status">
                    {searchQuery
                      ? `No ${label.toLowerCase()} match your search.`
                      : `No ${label.toLowerCase()} listed yet.`}
                  </p>
                )}
              </>
            )}
          </div>
        ))}
      </section>
    </>
  );
}

function OfferingList({
  items,
  collection,
  selections,
  catalogCards,
  onChange,
}: {
  items: StorefrontListing[];
  collection: Collection;
  selections: InquirySelections;
  catalogCards: boolean;
  onChange: (selections: InquirySelections) => void;
}) {
  const single =
    collection === "venues" ? selections.venue : selections.package;
  const serviceLimit =
    collection === "services" &&
    selections.services.length >= MAX_BOOKING_ADDON_SERVICES;

  return (
    <>
      {serviceLimit && (
        <p className="salikha-note" role="status">
          Remove a service before adding another. You can request up to{" "}
          {MAX_BOOKING_ADDON_SERVICES}.
        </p>
      )}
      <ul
        className={
          catalogCards
            ? "salikha-inquiry-catalog-cards"
            : "salikha-inquiry-offerings"
        }
      >
        {items.map((item) => {
          const isService = collection === "services";

          const selected = isService
            ? selections.services.some(({ id }) => id === item.id)
            : single?.id === item.id;

          const onSelect = selected
            ? undefined
            : () => onChange(selectInquiryListing(selections, item));

          const disabled = !selected && serviceLimit;

          if (catalogCards)
            return (
              <li key={item.id}>
                <CatalogPickerOption
                  name={item.name}
                  description={item.description ?? ""}
                  imageUrl={item.imageUrl}
                  selected={selected}
                  disabled={disabled}
                  onSelect={onSelect}
                />
              </li>
            );

          const action = selected
            ? "Selected"
            : !isService && single
              ? "Replace"
              : "Add";

          return (
            <li key={item.id} data-selected={selected || undefined}>
              <span>{item.name}</span>
              <Button
                size="small"
                variant={selected ? "plain" : "secondary"}
                className={selected ? "salikha-inquiry-selected" : undefined}
                aria-disabled={selected || undefined}
                disabled={disabled}
                tabIndex={selected ? -1 : undefined}
                icon={action === "Add" ? "plus" : undefined}
                aria-label={`${action} ${item.name}`}
                onClick={onSelect}
              >
                {selected && <Icon name="check" size={15} />}
                {action}
              </Button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function InquirySelectionSummary({
  selections,
  errors,
  onChange,
}: {
  selections: InquirySelections;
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
      <h3 id={headerId}>Your selections</h3>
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
              {onChange && (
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
