import type {
  PackageContent,
  PackageInclusion,
  PackageInclusionUnit,
} from "@event-management/contracts/catalog";
import { PACKAGE_INCLUSION_UNITS } from "@event-management/contracts/catalog-service-terms";
import { Button, FormField, Input, Select, Textarea } from "@event-management/ui";
import {
  centavosToPesos,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";

export type PackageReferenceOption = { id: string; name: string };

export type PackageReferences = {
  services: PackageReferenceOption[];
  venues: PackageReferenceOption[];
};

const UNIT_LABELS: Record<PackageInclusionUnit, string> = {
  pax: "Per guest",
  hour: "Per hour",
  item: "Per item",
  team: "Per team",
  event: "Per event",
};

const inclusionLabel = (inclusion: PackageInclusion) => {
  if (inclusion.type === "service") return "Linked service";
  if (inclusion.type === "item")
    return `${inclusion.quantity} × ${inclusion.name || "item"}`;
  return inclusion.text;
};

function move<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function InclusionRow({
  inclusion,
  index,
  count,
  references,
  onChange,
  onRemove,
  onMove,
}: {
  inclusion: PackageInclusion;
  index: number;
  count: number;
  references?: PackageReferences;
  onChange: (next: PackageInclusion) => void;
  onRemove: () => void;
  onMove: (to: number) => void;
}) {
  return (
    <li className="pe-inclusion">
      <div className="pe-inclusion-tools">
        <Button
          variant="secondary"
          aria-label={`Move ${inclusionLabel(inclusion)} up`}
          disabled={index === 0}
          onClick={() => onMove(index - 1)}
        >
          ↑
        </Button>
        <Button
          variant="secondary"
          aria-label={`Move ${inclusionLabel(inclusion)} down`}
          disabled={index === count - 1}
          onClick={() => onMove(index + 1)}
        >
          ↓
        </Button>
        <Button
          variant="secondary"
          size="icon"
          icon="trash"
          aria-label={`Remove ${inclusionLabel(inclusion)}`}
          onClick={onRemove}
        />
      </div>
      {inclusion.type === "service" ? (
        <div className="pe-inclusion-fields">
          <FormField label="Service" className="pe-inclusion-service">
            {(field) => (
              <Select
                {...field}
                value={inclusion.service_id}
                onChange={(event) =>
                  onChange({
                    ...inclusion,
                    service_id: event.target.value,
                  })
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
                {!references?.services.some(
                  (service) => service.id === inclusion.service_id,
                ) && (
                  <option value={inclusion.service_id}>
                    Linked service
                  </option>
                )}
              </Select>
            )}
          </FormField>
          <FormField label="Guests">
            {(field) => (
              <Input
                {...field}
                type="number"
                min="1"
                step="1"
                value={inclusion.pax ?? ""}
                onChange={(event) =>
                  onChange({
                    ...inclusion,
                    pax:
                      event.target.value === ""
                        ? undefined
                        : Number(event.target.value),
                  })
                }
              />
            )}
          </FormField>
          <FormField label="Minutes">
            {(field) => (
              <Input
                {...field}
                type="number"
                min="1"
                step="1"
                value={inclusion.minutes ?? ""}
                onChange={(event) =>
                  onChange({
                    ...inclusion,
                    minutes:
                      event.target.value === ""
                        ? undefined
                        : Number(event.target.value),
                  })
                }
              />
            )}
          </FormField>
        </div>
      ) : inclusion.type === "item" ? (
        <div className="pe-inclusion-fields">
          <FormField label="Item" className="pe-inclusion-name">
            {(field) => (
              <Input
                {...field}
                required
                maxLength={500}
                placeholder="e.g. Welcome drinks"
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
                value={inclusion.quantity}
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
        </div>
      ) : (
        <FormField label="Note" className="pe-inclusion-note">
          {(field) => (
            <Textarea
              {...field}
              required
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
      )}
    </li>
  );
}

export function PackageContentsFields({
  content,
  onChange,
  references,
}: {
  content: PackageContent;
  onChange: (content: PackageContent) => void;
  references?: PackageReferences;
}) {
  const contents = content.contents ?? { inclusions: [], exclusions: [] };

  const setContents = (next: typeof contents) =>
    onChange({ ...content, contents: next });

  const setInclusions = (inclusions: PackageInclusion[]) =>
    setContents({ ...contents, inclusions });

  const updateInclusion = (index: number, next: PackageInclusion) =>
    setInclusions(
      contents.inclusions.map((item, i) => (i === index ? next : item)),
    );

  const addInclusion = (inclusion: PackageInclusion) =>
    setInclusions([...contents.inclusions, inclusion]);

  return (
    <div className="pe-contents">
      <section className="pe-contents-section">
        <h3>Venue</h3>
        <div className="form-grid">
          <FormField label="Linked venue">
            {(field) => (
              <Select
                {...field}
                value={content.venueId ?? ""}
                onChange={(event) =>
                  onChange({
                    ...content,
                    venueId: event.target.value || null,
                    venueIsOptional: event.target.value
                      ? (content.venueIsOptional ?? false)
                      : false,
                  })
                }
              >
                <option value="">No venue</option>
                {(references?.venues ?? []).map((venue) => (
                  <option key={venue.id} value={venue.id}>
                    {venue.name}
                  </option>
                ))}
                {content.venueId &&
                  !references?.venues.some(
                    (venue) => venue.id === content.venueId,
                  ) && (
                    <option value={content.venueId}>Linked venue</option>
                  )}
              </Select>
            )}
          </FormField>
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

      <section className="pe-contents-section">
        <h3>Timing &amp; payment</h3>
        <div className="form-grid">
          <FormField label="Duration (hours)">
            {(field) => (
              <Input
                {...field}
                type="number"
                min="0"
                step="0.5"
                value={
                  content.durationMinutes != null
                    ? content.durationMinutes / 60
                    : ""
                }
                onChange={(event) =>
                  onChange({
                    ...content,
                    durationMinutes:
                      event.target.value === ""
                        ? null
                        : Math.round(Number(event.target.value) * 60),
                  })
                }
              />
            )}
          </FormField>
          <FormField
            label="Required down payment (PHP)"
            description="Leave blank for no default down payment."
          >
            {(field) => (
              <Input
                {...field}
                type="number"
                min="0"
                step="0.01"
                value={
                  content.defaultDownPaymentMinor != null
                    ? String(centavosToPesos(content.defaultDownPaymentMinor))
                    : ""
                }
                onChange={(event) =>
                  onChange({
                    ...content,
                    defaultDownPaymentMinor:
                      event.target.value === ""
                        ? null
                        : pesosToCentavos(Number(event.target.value)),
                  })
                }
              />
            )}
          </FormField>
        </div>
      </section>

      <section className="pe-contents-section">
        <h3>Inclusions</h3>
        {contents.inclusions.length > 0 && (
          <ul className="pe-inclusions">
            {contents.inclusions.map((inclusion, index) => (
              <InclusionRow
                key={index}
                inclusion={inclusion}
                index={index}
                count={contents.inclusions.length}
                references={references}
                onChange={(next) => updateInclusion(index, next)}
                onRemove={() =>
                  setInclusions(
                    contents.inclusions.filter((_, i) => i !== index),
                  )
                }
                onMove={(to) =>
                  setInclusions(move(contents.inclusions, index, to))
                }
              />
            ))}
          </ul>
        )}
        <div className="pe-inclusion-add">
          <Button
            variant="secondary"
            icon="plus"
            disabled={!references?.services.length}
            title={
              references?.services.length
                ? undefined
                : "Add services to this organizer's catalog first"
            }
            onClick={() =>
              addInclusion({
                type: "service",
                service_id: references?.services[0]?.id ?? "",
              })
            }
          >
            Add service
          </Button>
          <Button
            variant="secondary"
            icon="plus"
            onClick={() =>
              addInclusion({ type: "item", name: "", quantity: 1, unit: "item" })
            }
          >
            Add item
          </Button>
          <Button
            variant="secondary"
            icon="plus"
            onClick={() => addInclusion({ type: "note", text: "" })}
          >
            Add note
          </Button>
        </div>
      </section>

      <section className="pe-contents-section">
        <h3>Exclusions</h3>
        <p className="pe-field-note">
          Things customers should know are not part of this package.
        </p>
        {contents.exclusions.length > 0 && (
          <ul className="pe-inclusions">
            {contents.exclusions.map((exclusion, index) => (
              <li className="pe-inclusion" key={index}>
                <div className="pe-inclusion-tools">
                  <Button
                    variant="secondary"
                    aria-label="Move exclusion up"
                    disabled={index === 0}
                    onClick={() =>
                      setContents({
                        ...contents,
                        exclusions: move(contents.exclusions, index, index - 1),
                      })
                    }
                  >
                    ↑
                  </Button>
                  <Button
                    variant="secondary"
                    aria-label="Move exclusion down"
                    disabled={index === contents.exclusions.length - 1}
                    onClick={() =>
                      setContents({
                        ...contents,
                        exclusions: move(contents.exclusions, index, index + 1),
                      })
                    }
                  >
                    ↓
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    icon="trash"
                    aria-label="Remove exclusion"
                    onClick={() =>
                      setContents({
                        ...contents,
                        exclusions: contents.exclusions.filter(
                          (_, i) => i !== index,
                        ),
                      })
                    }
                  />
                </div>
                <FormField label="Exclusion" className="pe-inclusion-note">
                  {(field) => (
                    <Input
                      {...field}
                      required
                      maxLength={500}
                      value={exclusion}
                      onChange={(event) =>
                        setContents({
                          ...contents,
                          exclusions: contents.exclusions.map((item, i) =>
                            i === index ? event.target.value : item,
                          ),
                        })
                      }
                    />
                  )}
                </FormField>
              </li>
            ))}
          </ul>
        )}
        <div className="pe-inclusion-add">
          <Button
            variant="secondary"
            icon="plus"
            onClick={() =>
              setContents({ ...contents, exclusions: [...contents.exclusions, ""] })
            }
          >
            Add exclusion
          </Button>
        </div>
      </section>
    </div>
  );
}
