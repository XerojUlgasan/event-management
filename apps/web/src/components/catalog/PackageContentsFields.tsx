import type {
  CatalogPackage,
  PackageContent,
  PackageInclusion,
  PackageInclusionUnit,
} from "@event-management/contracts/catalog";
import {
  PACKAGE_ADDON_UNITS,
  PACKAGE_INCLUSION_UNITS,
  type PackageAddon,
  type PackageAddonUnit,
} from "@event-management/contracts/catalog-service-terms";
import { MAX_PACKAGE_ADDONS } from "@event-management/contracts/limits/catalog";
import {
  Button,
  CatalogThumbnail,
  DetailRows,
  Icon,
  FormField,
  Input,
  InputGroup,
  SearchField,
  Select,
  Textarea,
  type IconName,
} from "@event-management/ui";
import { useEffect, useId, useState } from "react";
import {
  centavosToPesos,
  formatQuotationMoney,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";
import {
  addedRow,
  pinnedService,
  type PricingType,
} from "../../lib/utils/catalog/package-service-settings";
import type {
  PackageReferenceOption,
  PackageReferences,
} from "../../lib/utils/catalog/package-references";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import { CatalogChoiceGrid } from "./CatalogChoiceGrid";
import { PackageServiceSettings } from "./PackageServiceSettings";

type FieldsProps = {
  content: PackageContent;
  onChange: (content: PackageContent) => void;
};

const UNIT_LABELS: Record<PackageInclusionUnit, string> = {
  pax: "Per guest",
  hour: "Per hour",
  item: "Per item",
  team: "Per team",
  event: "Per event",
};

const contentsOf = (content: PackageContent) =>
  content.contents ?? { inclusions: [], exclusions: [] };

function move<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);

  return next;
}

export function RowTools({
  name,
  index,
  count,
  onMove,
  onRemove,
}: {
  name: string;
  index: number;
  count: number;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  return (
    <div className="pes-row-tools">
      <Button
        variant="plain"
        className="pes-move-up"
        icon="chevron"
        aria-label={`Move ${name} up`}
        disabled={index === 0}
        onClick={() => onMove(index - 1)}
      />
      <Button
        variant="plain"
        className="pes-move-down"
        icon="chevron"
        aria-label={`Move ${name} down`}
        disabled={index === count - 1}
        onClick={() => onMove(index + 1)}
      />
      <Button
        variant="plain"
        icon="trash"
        aria-label={`Remove ${name}`}
        onClick={onRemove}
      />
    </div>
  );
}

function InclusionFields({
  inclusion,
  onChange,
}: {
  inclusion: PackageInclusion;
  onChange: (next: PackageInclusion) => void;
}) {
  if (inclusion.type === "note")
    return (
      <FormField label="Note" className="full">
        {(field) => (
          <Textarea
            {...field}
            rows={2}
            maxLength={2000}
            placeholder="Plain-text detail shown to customers"
            value={inclusion.text}
            onChange={(event) =>
              onChange({ ...inclusion, text: event.target.value })
            }
          />
        )}
      </FormField>
    );

  if (inclusion.type === "item")
    return (
      <>
        <FormField label="Item" className="full">
          {(field) => (
            <Input
              {...field}
              maxLength={500}
              placeholder="e.g. Banquet chairs"
              value={inclusion.name}
              onChange={(event) =>
                onChange({ ...inclusion, name: event.target.value })
              }
            />
          )}
        </FormField>
        <FormField label="Quantity">
          {(field) => (
            <Input
              {...field}
              type="number"
              min="0"
              step={inclusion.unit === "hour" ? "0.5" : "1"}
              value={inclusion.quantity || ""}
              onChange={(event) =>
                onChange({
                  ...inclusion,
                  quantity: Number(event.target.value),
                })
              }
            />
          )}
        </FormField>
        <FormField label="Unit">
          {(field) => (
            <Select
              {...field}
              value={inclusion.unit}
              onChange={(event) =>
                onChange({
                  ...inclusion,
                  unit: event.target.value as PackageInclusionUnit,
                })
              }
            >
              {PACKAGE_INCLUSION_UNITS.map((unit) => (
                <option key={unit} value={unit}>
                  {UNIT_LABELS[unit]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      </>
    );

  return null;
}

/** Above this many options the grid gets a search field. */
const SEARCHABLE_OPTIONS = 6;

function ReferenceGrid({
  label,
  type,
  icon,
  options,
  selected,
  onSelect,
  noneLabel,
  minimumGuests,
}: {
  label: string;
  type: "radio" | "checkbox";
  icon: IconName;
  options: PackageReferenceOption[];
  selected: string[];
  onSelect: (id: string, checked: boolean) => void;
  /** Adds a first card with an empty id that clears the choice. */
  noneLabel?: string;
  minimumGuests?: number;
}) {
  const name = useId();
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();

  const results = options.filter(
    (option) =>
      selected.includes(option.id) ||
      [option.name, option.location].some((value) =>
        value?.toLowerCase().includes(query),
      ),
  );

  return (
    <div className="pes-picker">
      {options.length > SEARCHABLE_OPTIONS && (
        <SearchField
          type="search"
          aria-label={`Search ${label.toLowerCase()}`}
          placeholder={`Search ${label.toLowerCase()}`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      {!results.length && query && (
        <p role="status">No {label.toLowerCase()} match your search.</p>
      )}
      <CatalogChoiceGrid
        type={type}
        name={name}
        role={type === "radio" ? "radiogroup" : "group"}
        aria-label={label}
        onSelect={onSelect}
        choices={[
          ...(noneLabel
            ? [{ id: "", name: noneLabel, icon, selected: !selected.length }]
            : []),
          ...results.map((option) => ({
            id: option.id,
            name: option.name,
            imageUrl: option.imageUrl,
            icon,
            disabled:
              minimumGuests != null &&
              !selected.includes(option.id) &&
              (option.maxGuests == null || option.maxGuests < minimumGuests),
            subline: [
              option.location,
              option.priceLabel,
              minimumGuests != null &&
              (option.maxGuests == null || option.maxGuests < minimumGuests)
                ? `Capacity ${option.maxGuests ?? "unknown"}; ${minimumGuests} guests included`
                : null,
            ]
              .filter(Boolean)
              .join(" · "),
            selected: selected.includes(option.id),
          })),
        ]}
      />
    </div>
  );
}

export function PackageInclusionsFields({
  content,
  onChange,
  references,
  savedServices = [],
  fieldErrors = {},
  onClearFieldErrors,
  pricingTypes,
  onPricingTypeChange,
  contentOnly = false,
}: FieldsProps & {
  /** Same-organizer services and venues for the pickers. */
  references?: PackageReferences;
  contentOnly?: boolean;
  /** Included services as last saved, with their pinned and latest terms. */
  savedServices?: CatalogPackage["services"];
  fieldErrors?: Record<string, string>;
  onClearFieldErrors?: (serviceId: string, fields: string[]) => void;
  /** Pricing types picked while editing, by service id. */
  pricingTypes: Record<string, PricingType | undefined>;
  onPricingTypeChange: (serviceId: string, type?: PricingType) => void;
}) {
  const contents = contentsOf(content);
  const { inclusions } = contents;

  const set = (next: PackageInclusion[]) =>
    onChange({ ...content, contents: { ...contents, inclusions: next } });

  const venues = references?.venues ?? [];
  const services = references?.services ?? [];

  const chosen = content.services ?? [];
  const [expanded, setExpanded] = useState<string | null>(
    chosen[0]?.serviceId ?? null,
  );
  const [search, setSearch] = useState("");
  const [onlySelected, setOnlySelected] = useState(false);

  const firstError = Object.keys(fieldErrors)
    .find((key) => key.startsWith("services."))
    ?.split(".")[1];

  useEffect(() => {
    if (!firstError) return;

    setSearch("");
    setExpanded(firstError);
  }, [firstError, fieldErrors]);

  const options = new Map(services.map((service) => [service.id, service]));

  const savedById = new Map(
    savedServices.map((service) => [service.serviceId, service]),
  );

  const order = onlySelected
    ? chosen.map((row) => row.serviceId)
    : Array.from(
        new Set([...options.keys(), ...chosen.map((row) => row.serviceId)]),
      );

  const matches = order.filter((id) =>
    (options.get(id)?.name ?? savedById.get(id)?.name ?? "")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );

  const venueIds =
    (content as PackageContent & { venueIds?: string[] }).venueIds ??
    (content.venueId ? [content.venueId] : []);

  return (
    <>
      {!contentOnly && (
        <section className="pes-section">
          <h3>Included venues</h3>
          <ReferenceGrid
            label="Venues"
            type="checkbox"
            icon="location"
            minimumGuests={content.maxGuests}
            options={[
              ...venues,
              ...venueIds
                .filter((id) => !venues.some((venue) => venue.id === id))
                .map((id) => ({ id, name: "Linked venue" })),
            ]}
            selected={venueIds}
            onSelect={(id, checked) => {
              const next = checked
                ? [...venueIds, id]
                : venueIds.filter((value) => value !== id);

              onChange({
                ...content,
                venueIds: next,
                venueId: next[0] ?? null,
                venueIsOptional: false,
              } as PackageContent);
            }}
          />
          {!venueIds.length && <p>No included venues selected.</p>}
        </section>
      )}
      <section className="pes-section">
        <h3>What’s included</h3>
        {!contentOnly && (
          <>
            <div className="pes-service-filter">
              <SearchField
                type="search"
                aria-label="Search services"
                placeholder="Search services"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <Button
                variant={onlySelected ? "primary" : "secondary"}
                aria-pressed={onlySelected}
                onClick={() => setOnlySelected(!onlySelected)}
              >
                Selected ({chosen.length})
              </Button>
            </div>
            <div
              role="group"
              aria-label="Services"
              className="pes-service-list"
            >
              {!matches.length && (
                <p role="status">
                  {!order.length
                    ? onlySelected
                      ? "No services selected."
                      : "No services available to add."
                    : "No services match your search."}
                </p>
              )}
              {matches.map((id) => {
                const service = options.get(id);
                const saved = savedById.get(id);

                const index = chosen.findIndex((item) => item.serviceId === id);

                const row = chosen[index];
                const source =
                  saved && saved.serviceVersionId === row?.serviceVersionId
                    ? saved
                    : (service ?? saved);
                const name = source?.name ?? "Unavailable service";
                const pinned = row ? pinnedService(row, saved, service) : {};

                const itemAddons =
                  pinned.addons?.filter(({ unit }) => unit === "item") ?? [];

                const prefix = `services.${id}.`;
                const isOpen = Boolean(row && expanded === id);
                const display = row?.useStandaloneConfig ? pinned.terms : row;
                const summary = row
                  ? [
                      row.addPriceMinor === undefined
                        ? "Set price to add"
                        : row.addPriceMinor
                          ? "Optional · " +
                            formatQuotationMoney(row.addPriceMinor)
                          : "Included",
                      display?.includedPax && display.includedPax + " pax",
                      display?.includedMinutes &&
                        display.includedMinutes / 60 + " hr",
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : service?.priceLabel;

                return (
                  <div
                    key={id}
                    className="pes-service-choice"
                    data-open={isOpen}
                  >
                    <div className="pes-service-head">
                      <label>
                        <Input
                          type="checkbox"
                          variant="plain"
                          checked={!!row}
                          aria-label={name}
                          onChange={(event) => {
                            const add = event.target.checked;

                            if (add && !service) return;

                            const next =
                              add && service
                                ? [...chosen, addedRow(service, chosen.length)]
                                : chosen.filter(
                                    (item) => item.serviceId !== id,
                                  );

                            onPricingTypeChange(id, undefined);
                            setExpanded(add ? id : null);
                            onChange({
                              ...content,
                              services: next.map((item, sortOrder) => ({
                                ...item,
                                sortOrder,
                              })),
                            });
                          }}
                        />
                        <span className="pes-service-photo">
                          {source?.imageUrl ? (
                            <CatalogThumbnail
                              src={catalogMediaSrc(source.imageUrl)}
                            />
                          ) : (
                            <Icon name="spark" />
                          )}
                        </span>
                        <span>
                          <strong>{name}</strong>
                          <small>{summary}</small>
                        </span>
                      </label>
                      {row && (
                        <Button
                          variant="secondary"
                          aria-expanded={isOpen}
                          aria-label={(isOpen ? "Close " : "Edit ") + name}
                          onClick={() => setExpanded(isOpen ? null : id)}
                        >
                          {isOpen ? "Close" : "Edit"}
                        </Button>
                      )}
                    </div>
                    {row && isOpen && (
                      <div className="pes-row pes-service-row">
                        <h4 className="pes-service-context" aria-label={name}>
                          {content.name || "Untitled package"} · {name}
                        </h4>
                        <PackageServiceSettings
                          picked={pricingTypes[row.serviceId]}
                          onPick={(type) =>
                            onPricingTypeChange(row.serviceId, type)
                          }
                          row={row}
                          pinned={pinned.terms}
                          versionNumber={pinned.versionNumber}
                          latest={pinned.latest}
                          errors={Object.fromEntries(
                            Object.entries(fieldErrors).flatMap(
                              ([key, message]) =>
                                key.startsWith(prefix)
                                  ? [[key.slice(prefix.length), message]]
                                  : [],
                            ),
                          )}
                          onChange={(next) => {
                            onClearFieldErrors?.(
                              row.serviceId,
                              (
                                Object.keys(next) as (keyof typeof next)[]
                              ).filter((field) => next[field] !== row[field]),
                            );
                            onChange({
                              ...content,
                              services: (content.services ?? []).map((item) =>
                                item.serviceId === row.serviceId ? next : item,
                              ),
                            });
                          }}
                        />
                        {itemAddons.length > 0 && (
                          <section aria-label="Service add-ons">
                            <h5>Service add-ons</h5>
                            <DetailRows
                              items={itemAddons.map((addon) => ({
                                id: addon.id,
                                label: addon.label,
                                value: `${formatQuotationMoney(addon.priceMinor)} per item`,
                              }))}
                            />
                          </section>
                        )}
                        <RowTools
                          name={name}
                          index={index}
                          count={(content.services ?? []).length}
                          onMove={(to) => {
                            setOnlySelected(true);
                            setSearch("");
                            onChange({
                              ...content,
                              services: move(
                                content.services ?? [],
                                index,
                                to,
                              ).map((item, sortOrder) => ({
                                ...item,
                                sortOrder,
                              })),
                            });
                          }}
                          onRemove={() =>
                            onChange({
                              ...content,
                              services: (content.services ?? [])
                                .filter(
                                  (item) => item.serviceId !== row.serviceId,
                                )
                                .map((item, sortOrder) => ({
                                  ...item,
                                  sortOrder,
                                })),
                            })
                          }
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
        {inclusions.length > 0 && (
          <ul className="pes-rows">
            {inclusions.map((inclusion, index) => (
              <li className="pes-row" key={index}>
                <div className="form-grid">
                  <InclusionFields
                    inclusion={inclusion}
                    onChange={(next) =>
                      set(
                        inclusions.map((item, i) =>
                          i === index ? next : item,
                        ),
                      )
                    }
                  />
                </div>
                <RowTools
                  name={`inclusion ${index + 1}`}
                  index={index}
                  count={inclusions.length}
                  onMove={(to) => set(move(inclusions, index, to))}
                  onRemove={() => set(inclusions.filter((_, i) => i !== index))}
                />
              </li>
            ))}
          </ul>
        )}
        <div className="pes-add">
          <Button
            variant="secondary"
            icon="plus"
            onClick={() =>
              set([
                ...inclusions,
                { type: "item", name: "", quantity: 1, unit: "item" },
              ])
            }
          >
            Add item
          </Button>
          <Button
            variant="secondary"
            icon="plus"
            onClick={() => set([...inclusions, { type: "note", text: "" }])}
          >
            Add note
          </Button>
        </div>
      </section>
    </>
  );
}

export function PackageExclusionsFields({ content, onChange }: FieldsProps) {
  const contents = contentsOf(content);
  const { exclusions } = contents;

  const set = (next: string[]) =>
    onChange({ ...content, contents: { ...contents, exclusions: next } });

  return (
    <section className="pes-section">
      <h3>What’s excluded</h3>
      {exclusions.length > 0 && (
        <ul className="pes-rows">
          {exclusions.map((exclusion, index) => (
            <li className="pes-row" key={index}>
              <FormField label={`Exclusion ${index + 1}`}>
                {(field) => (
                  <Input
                    {...field}
                    maxLength={500}
                    placeholder="e.g. Corkage"
                    value={exclusion}
                    onChange={(event) =>
                      set(
                        exclusions.map((item, i) =>
                          i === index ? event.target.value : item,
                        ),
                      )
                    }
                  />
                )}
              </FormField>
              <RowTools
                name={`exclusion ${index + 1}`}
                index={index}
                count={exclusions.length}
                onMove={(to) => set(move(exclusions, index, to))}
                onRemove={() => set(exclusions.filter((_, i) => i !== index))}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="pes-add">
        <Button
          variant="secondary"
          icon="plus"
          onClick={() => set([...exclusions, ""])}
        >
          Add exclusion
        </Button>
      </div>
    </section>
  );
}

export function PackageAddonsFields({
  content,
  onChange,
  itemsOnly = false,
}: FieldsProps & { itemsOnly?: boolean }) {
  const addons = content.addons ?? [];

  const set = (next: PackageAddon[]) => onChange({ ...content, addons: next });

  const update = (index: number, patch: Partial<PackageAddon>) =>
    set(
      addons.map((addon, i) => (i === index ? { ...addon, ...patch } : addon)),
    );

  return (
    <section className="pes-section">
      <h3>{itemsOnly ? "Item add-ons" : "Optional add-ons"}</h3>
      {addons.length > 0 && (
        <ul className="pes-rows">
          {addons.map((addon, index) => (
            <li className="pes-row" key={addon.id}>
              <div className="form-grid">
                <FormField label="Add-on" className="full">
                  {(field) => (
                    <Input
                      {...field}
                      maxLength={200}
                      placeholder={
                        itemsOnly ? "e.g. Dessert platter" : "e.g. Extra guest"
                      }
                      value={addon.label}
                      onChange={(event) =>
                        update(index, { label: event.target.value })
                      }
                    />
                  )}
                </FormField>
                <FormField label="Price">
                  {(field) => (
                    <InputGroup leading={<span>₱</span>}>
                      <Input
                        {...field}
                        variant="plain"
                        type="number"
                        min="0"
                        step="0.01"
                        value={
                          addon.priceMinor
                            ? centavosToPesos(addon.priceMinor)
                            : ""
                        }
                        onChange={(event) =>
                          update(index, {
                            priceMinor: pesosToCentavos(
                              Number(event.target.value),
                            ),
                          })
                        }
                      />
                    </InputGroup>
                  )}
                </FormField>
                <FormField
                  label="Charged per"
                  error={
                    addon.unit !== "item" &&
                    addons.findIndex((other) => other.unit === addon.unit) !==
                      index
                      ? `Only one per-${addon.unit} add-on is allowed`
                      : undefined
                  }
                >
                  {(field) => (
                    <Select
                      {...field}
                      disabled={itemsOnly}
                      value={addon.unit}
                      onChange={(event) =>
                        update(index, {
                          unit: event.target.value as PackageAddonUnit,
                        })
                      }
                    >
                      {(itemsOnly
                        ? ["item" as const]
                        : PACKAGE_ADDON_UNITS
                      ).map((unit) => (
                        <option key={unit} value={unit}>
                          {unit[0].toUpperCase() + unit.slice(1)}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
              </div>
              <RowTools
                name={`add-on ${index + 1}`}
                index={index}
                count={addons.length}
                onMove={(to) => set(move(addons, index, to))}
                onRemove={() => set(addons.filter((_, i) => i !== index))}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="pes-add">
        <Button
          variant="secondary"
          icon="plus"
          disabled={addons.length >= MAX_PACKAGE_ADDONS}
          onClick={() =>
            set([
              ...addons,
              {
                id: crypto.randomUUID(),
                label: "",
                unit: itemsOnly ? "item" : "guest",
                priceMinor: 0,
              },
            ])
          }
        >
          Add add-on
        </Button>
      </div>
    </section>
  );
}
