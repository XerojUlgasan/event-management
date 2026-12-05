import { useId, useState } from "react";
import { Button, FormField, Input, Tabs } from "@event-management/ui";
import { catalogCollections } from "@event-management/contracts/organizer-catalog";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
} from "@event-management/contracts/limits/booking-requests";
import type { StorefrontListing } from "../../../lib/data/salikha/storefront";
import {
  selectInquiryListing,
  type InquirySelections,
} from "../../../lib/services/salikha/storefront-intent";

const collections = ["packages", "services", "venues"] as const;

type Collection = (typeof collections)[number];

export function StorefrontInquirySelections({
  items,
  selections,
  initialCollection,
  onChange,
}: {
  items: readonly StorefrontListing[];
  selections: InquirySelections;
  initialCollection?: StorefrontListing["collection"];
  onChange: (selections: InquirySelections) => void;
}) {
  const id = useId();
  const [collection, setCollection] = useState<Collection>(
    initialCollection === "services" || initialCollection === "venues"
      ? initialCollection
      : "packages",
  );
  const [search, setSearch] = useState("");

  const tabs = collections.map((value) => ({
    value,
    label: catalogCollections[value],
    id: `${id}-${value}-tab`,
    panelId: `${id}-${value}-panel`,
  }));

  return (
    <div className="salikha-inquiry-selection-layout">
      <InquirySelectionSummary selections={selections} onChange={onChange} />
      <section
        aria-label="Organizer catalog"
        className="salikha-inquiry-picker"
      >
        <Tabs
          role="tablist"
          aria-label="Offering types"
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
            role="tabpanel"
            aria-labelledby={tabId}
            id={panelId}
            hidden={collection !== value}
          >
            {collection === value && (
              <>
                <FormField label={`Search ${label.toLowerCase()}`}>
                  {(props) => (
                    <Input
                      {...props}
                      type="search"
                      autoComplete="off"
                      name="catalogSearch"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  )}
                </FormField>
                <OfferingList
                  items={items.filter(
                    (item) =>
                      item.collection === collection &&
                      item.name
                        .toLowerCase()
                        .includes(search.trim().toLowerCase()),
                  )}
                  collection={collection}
                  selections={selections}
                  onChange={onChange}
                />
              </>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}

function OfferingList({
  items,
  collection,
  selections,
  onChange,
}: {
  items: StorefrontListing[];
  collection: Collection;
  selections: InquirySelections;
  onChange: (selections: InquirySelections) => void;
}) {
  const single =
    collection === "venues" ? selections.venue : selections.package;
  const serviceLimit =
    collection === "services" &&
    selections.services.length >= MAX_BOOKING_ADDON_SERVICES;

  if (!items.length)
    return <p className="salikha-note">No matching listings.</p>;

  return (
    <ul className="salikha-inquiry-offerings">
      {items.map((item) => {
        const isService = collection === "services";

        const selected = isService
          ? selections.services.some(({ id }) => id === item.id)
          : single?.id === item.id;

        const action = selected
          ? "Selected"
          : !isService && single
            ? "Replace"
            : "Add";

        return (
          <li key={item.id}>
            <span>{item.name}</span>
            <Button
              size="small"
              variant="secondary"
              disabled={selected || serviceLimit}
              aria-label={`${action} ${item.name}`}
              onClick={() => onChange(selectInquiryListing(selections, item))}
            >
              {action}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export function InquirySelectionSummary({
  selections,
  onChange,
}: {
  selections: InquirySelections;
  onChange?: (selections: InquirySelections) => void;
}) {
  const { package: pkg, venue, services } = selections;
  const headerId = useId();

  return (
    <section className="salikha-inquiry-selections" aria-labelledby={headerId}>
      <h3 id={headerId}>Your selections</h3>
      {!pkg && !venue && !services.length ? (
        <p className="salikha-note">You can continue with a custom request.</p>
      ) : (
        <ul>
          {pkg && (
            <li>
              <span>Package · {pkg.name}</span>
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
              <span>Venue · {venue.name}</span>
              {onChange && (
                <Remove
                  name={venue.name}
                  onClick={() => onChange({ ...selections, venue: undefined })}
                />
              )}
            </li>
          )}
          {services.map(({ id, name, requestedHours }) => (
            <li key={id}>
              <div>
                <span>Service · {name}</span>
                {onChange ? (
                  <FormField label={`Requested hours for ${name} (optional)`}>
                    {(props) => (
                      <Input
                        {...props}
                        name={`requestedHours-${id}`}
                        type="number"
                        min={1}
                        max={MAX_BOOKING_ADDON_HOURS}
                        step={1}
                        value={requestedHours ?? ""}
                        onChange={(event) => {
                          const hours = event.target.value;

                          onChange({
                            ...selections,
                            services: services.map((service) =>
                              service.id === id
                                ? { ...service, requestedHours: hours }
                                : service,
                            ),
                          });
                        }}
                      />
                    )}
                  </FormField>
                ) : (
                  requestedHours && <span> · {requestedHours} hr</span>
                )}
              </div>
              {onChange && (
                <Remove
                  name={name}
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
      variant="secondary"
      size="icon"
      icon="close"
      aria-label={`Remove ${name}`}
      onClick={onClick}
    />
  );
}
