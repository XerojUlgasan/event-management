import { useId, useRef, useState } from "react";
import type {
  CustomerBookingFilters,
  CustomerBookingOptions,
} from "@event-management/contracts/booking-requests";
import { Button, FormField, Icon, Select } from "@event-management/ui";

const fields = [
  { key: "organizerId", label: "Organizer", list: "organizers" },
  { key: "packageId", label: "Package", list: "packages" },
  { key: "serviceId", label: "Service", list: "services" },
  { key: "venueId", label: "Venue", list: "venues" },
] as const;

export function CustomerEventFilters({
  filters,
  options,
  onChange,
}: {
  filters: CustomerBookingFilters;
  options: CustomerBookingOptions;
  onChange: (filters: CustomerBookingFilters) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const fieldsId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const organizerSelect = useRef<HTMLSelectElement>(null);

  const organizerNames = new Map(
    options.organizers.map(({ id, name }) => [id, name]),
  );

  const controls = fields.map(({ key, label, list }) => {
    const choices = options[list].map((option) => ({
      id: option.id,
      label:
        "organizerId" in option
          ? `${option.name} — ${organizerNames.get(option.organizerId) ?? "Organizer unavailable"}`
          : option.name,
    }));

    const value = filters[key];

    return {
      key,
      label,
      list,
      choices,
      selected: choices.find(({ id }) => id === value),
    };
  });

  const active = controls.filter(({ selected }) => selected);

  function clearOrRemove(next: CustomerBookingFilters) {
    const focusTarget = toggle.current?.getClientRects().length
      ? toggle.current
      : organizerSelect.current;
    focusTarget?.focus();
    onChange(next);
  }

  return (
    <div className="customer-event-filters">
      <Button
        ref={toggle}
        className="customer-event-filter-toggle"
        variant="secondary"
        icon="filter"
        aria-expanded={expanded}
        aria-controls={fieldsId}
        onClick={() => setExpanded((value) => !value)}
      >
        {expanded ? "Hide filters" : "Filters"}
      </Button>
      <div
        id={fieldsId}
        className="customer-event-fields"
        data-expanded={expanded}
      >
        {controls.map(({ key, label, list, choices }) => (
          <FormField key={key} label={label}>
            {(input) => (
              <Select
                {...input}
                ref={key === "organizerId" ? organizerSelect : undefined}
                value={filters[key] ?? ""}
                onChange={(event) =>
                  onChange({
                    ...filters,
                    [key]: event.currentTarget.value || undefined,
                  })
                }
              >
                <option value="">All {list}</option>
                {choices.map((choice) => (
                  <option key={choice.id} value={choice.id}>
                    {choice.label}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        ))}
      </div>
      {active.length > 0 && (
        <div
          className="customer-event-chips"
          role="group"
          aria-label="Active filters"
        >
          {active.map(
            ({ key, label, selected }) =>
              selected && (
                <Button
                  key={key}
                  variant="light"
                  size="small"
                  aria-label={`Remove ${label} filter: ${selected.label}`}
                  onClick={() =>
                    clearOrRemove({ ...filters, [key]: undefined })
                  }
                >
                  {selected.label} <Icon name="close" size={14} />
                </Button>
              ),
          )}
          <Button variant="link" onClick={() => clearOrRemove({})}>
            Clear all
          </Button>
        </div>
      )}
    </div>
  );
}
