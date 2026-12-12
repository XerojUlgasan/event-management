import type {
  CustomerBookingFilters,
  CustomerBookingOptions,
} from "@event-management/contracts/booking-requests";
import { Button, FormField, Icon, Select } from "@event-management/ui";
import { useId, useRef, useState } from "react";

const fields = [
  { key: "organizerId", list: "organizers", label: "Organizer" },
  { key: "packageId", list: "packages", label: "Package" },
  { key: "serviceId", list: "services", label: "Service" },
  { key: "venueId", list: "venues", label: "Venue" },
] as const;

export function CustomerEventFilters({
  options,
  filters,
  onChange,
  summary,
}: {
  options: CustomerBookingOptions;
  filters: CustomerBookingFilters;
  onChange: (filters: CustomerBookingFilters) => void;
  summary: string;
}) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();

  const organizers = new Map(
    options.organizers.map((item) => [item.id, item.name]),
  );

  const controls = fields.map(({ key, list, label }) => {
    const choices = options[list].map((item) => ({
      id: item.id,
      name:
        "organizerId" in item
          ? `${item.name} — ${organizers.get(item.organizerId)}`
          : item.name,
    }));

    return {
      key,
      list,
      label,
      choices,
      selected: choices.find((item) => item.id === filters[key]),
    };
  });

  const active = controls.filter((field) => field.selected);

  return (
    <div className="customer-event-filters">
      <div className="catalog-toolbar">
        <p className="catalog-results-summary" role="status">
          {summary}
        </p>
        <Button
          ref={toggle}
          variant="secondary"
          icon="filter"
          className="catalog-filter-toggle"
          aria-expanded={open}
          aria-controls={id}
          data-active={!!active.length || undefined}
          onClick={() => setOpen(!open)}
        >
          {open ? "Hide filters" : "Filters"}
          {active.length ? ` (${active.length})` : ""}
        </Button>
      </div>
      <div id={id} hidden={!open} className="customer-event-fields">
        {controls.map(({ key, list, label, choices }) => (
          <FormField key={key} label={label}>
            {(field) => (
              <Select
                {...field}
                value={filters[key] ?? ""}
                onChange={(event) =>
                  onChange({
                    ...filters,
                    [key]: event.target.value || undefined,
                  })
                }
              >
                <option value="">All {list}</option>
                {choices.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        ))}
      </div>
      {active.length > 0 && (
        <div className="customer-event-chips">
          {active.map(({ key, label, selected }) => (
            <Button
              key={key}
              variant="light"
              size="small"
              aria-label={`Remove ${label} filter: ${selected?.name}`}
              onClick={() => {
                toggle.current?.focus();
                onChange({ ...filters, [key]: undefined });
              }}
            >
              {selected?.name}
              <Icon name="close" size={14} />
            </Button>
          ))}
          <Button
            variant="link"
            onClick={() => {
              toggle.current?.focus();
              onChange({});
            }}
          >
            Clear filters
          </Button>
        </div>
      )}
    </div>
  );
}
