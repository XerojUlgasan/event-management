import type {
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
  FormField,
  Input,
  InputGroup,
  SearchField,
  Select,
  Textarea,
  type IconName,
} from "@event-management/ui";
import { useId, useState } from "react";
import {
  centavosToPesos,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";
import { CatalogChoiceGrid } from "./CatalogChoiceGrid";

export type PackageReferenceOption = {
  id: string;
  name: string;
  imageUrl?: string | null;
  location?: string | null;
  priceLabel?: string;
};

export type PackageReferences = {
  services: PackageReferenceOption[];
  venues: PackageReferenceOption[];
};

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

const optionalNumber = (value: string) =>
  value === "" ? undefined : Number(value);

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
  references,
  onChange,
}: {
  inclusion: PackageInclusion;
  references?: PackageReferences;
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

  return (
    <>
      <FormField label="Service" className="full">
        {(field) => (
          <Select
            {...field}
            value={inclusion.service_id}
            onChange={(event) =>
              onChange({ ...inclusion, service_id: event.target.value })
            }
          >
            <option value="" disabled>
              Choose a service…
            </option>
            {(references?.services ?? []).map((service) => (
              <option key={service.id} value={service.id}>
                {service.name}
              </option>
            ))}
            {inclusion.service_id &&
              !references?.services.some(
                (service) => service.id === inclusion.service_id,
              ) && <option value={inclusion.service_id}>Linked service</option>}
          </Select>
        )}
      </FormField>
      <FormField label="Guests">
        {(field) => (
          <InputGroup trailing={<span>guests</span>}>
            <Input
              {...field}
              variant="plain"
              type="number"
              min="1"
              step="1"
              value={inclusion.pax ?? ""}
              onChange={(event) =>
                onChange({
                  ...inclusion,
                  pax: optionalNumber(event.target.value),
                })
              }
            />
          </InputGroup>
        )}
      </FormField>
      <FormField label="Time">
        {(field) => (
          <InputGroup trailing={<span>minutes</span>}>
            <Input
              {...field}
              variant="plain"
              type="number"
              min="1"
              step="1"
              value={inclusion.minutes ?? ""}
              onChange={(event) =>
                onChange({
                  ...inclusion,
                  minutes: optionalNumber(event.target.value),
                })
              }
            />
          </InputGroup>
        )}
      </FormField>
    </>
  );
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
}: {
  label: string;
  type: "radio" | "checkbox";
  icon: IconName;
  options: PackageReferenceOption[];
  selected: string[];
  onSelect: (id: string, checked: boolean) => void;
  /** Adds a first card with an empty id that clears the choice. */
  noneLabel?: string;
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
            subline: [option.location, option.priceLabel]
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
}: FieldsProps & {
  /** Same-organizer services and venues for the pickers. */
  references?: PackageReferences;
}) {
  const contents = contentsOf(content);
  const { inclusions } = contents;

  const set = (next: PackageInclusion[]) =>
    onChange({ ...content, contents: { ...contents, inclusions: next } });

  const venues = references?.venues ?? [];
  const services = references?.services ?? [];

  return (
    <>
      <section className="pes-section">
        <h3>Venue</h3>
        <ReferenceGrid
          label="Venues"
          type="radio"
          icon="location"
          noneLabel="No venue"
          options={
            content.venueId &&
            !venues.some((venue) => venue.id === content.venueId)
              ? [...venues, { id: content.venueId, name: "Linked venue" }]
              : venues
          }
          selected={content.venueId ? [content.venueId] : []}
          onSelect={(venueId) =>
            onChange({
              ...content,
              venueId: venueId || null,
              venueIsOptional: venueId
                ? (content.venueIsOptional ?? false)
                : false,
            })
          }
        />
        <div className="form-grid">
          {content.venueId && (
            <FormField label="Venue requirement">
              {(field) => (
                <Select
                  {...field}
                  value={content.venueIsOptional ? "optional" : "required"}
                  onChange={(event) =>
                    onChange({
                      ...content,
                      venueIsOptional: event.target.value === "optional",
                    })
                  }
                >
                  <option value="required">Required</option>
                  <option value="optional">Optional</option>
                </Select>
              )}
            </FormField>
          )}
        </div>
      </section>
      <section className="pes-section">
        <h3>What’s included</h3>
        {services.length > 0 ? (
          <ReferenceGrid
            label="Services"
            type="checkbox"
            icon="spark"
            options={services}
            selected={inclusions.flatMap((inclusion) =>
              inclusion.type === "service" ? [inclusion.service_id] : [],
            )}
            onSelect={(serviceId, checked) =>
              set(
                checked
                  ? [...inclusions, { type: "service", service_id: serviceId }]
                  : inclusions.filter(
                      (inclusion) =>
                        inclusion.type !== "service" ||
                        inclusion.service_id !== serviceId,
                    ),
              )
            }
          />
        ) : (
          <p>No services available to add.</p>
        )}
        {inclusions.length > 0 && (
          <ul className="pes-rows">
            {inclusions.map((inclusion, index) => (
              <li className="pes-row" key={index}>
                <div className="form-grid">
                  <InclusionFields
                    inclusion={inclusion}
                    references={references}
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

export function PackageAddonsFields({ content, onChange }: FieldsProps) {
  const addons = content.addons ?? [];

  const set = (next: PackageAddon[]) => onChange({ ...content, addons: next });

  const update = (index: number, patch: Partial<PackageAddon>) =>
    set(
      addons.map((addon, i) => (i === index ? { ...addon, ...patch } : addon)),
    );

  return (
    <section className="pes-section">
      <h3>Optional add-ons</h3>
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
                      placeholder="e.g. Extra guest"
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
                <FormField label="Charged per">
                  {(field) => (
                    <Select
                      {...field}
                      value={addon.unit}
                      onChange={(event) =>
                        update(index, {
                          unit: event.target.value as PackageAddonUnit,
                        })
                      }
                    >
                      {PACKAGE_ADDON_UNITS.map((unit) => (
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
                unit: "guest",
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
