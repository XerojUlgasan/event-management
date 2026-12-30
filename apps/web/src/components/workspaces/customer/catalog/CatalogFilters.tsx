import { useRef, useState } from "react";
import { Button, Dialog, Icon, Input, Select } from "@event-management/ui";
import {
  EVENT_TYPES,
  MAX_CATALOG_FILTER_GUESTS,
  MAX_CATALOG_FILTER_PRICE_PESOS,
} from "@event-management/contracts/catalog-filters";
import { formatQuotationMoney as money } from "../../../../lib/utils/formatting/money";
import type { Filters } from "../../../../lib/utils/catalog/customer-discovery";

export function CatalogFilters({
  kind,
  filters,
  change,
}: {
  kind: string;
  filters: Filters;
  change: (f: Filters) => void;
}) {
  const [field, setField] = useState<"guests" | "budget" | null>(null);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const guests = field === "guests";
  const max = guests
    ? MAX_CATALOG_FILTER_GUESTS
    : MAX_CATALOG_FILTER_PRICE_PESOS;
  const hasGuests = kind === "packages" || kind === "venues";
  const hasBudget = kind !== "organizers";

  return (
    <div className="discovery-filters">
      <h1>Catalogs</h1>
      <label className="discovery-search">
        <Icon name="search" size={17} />
        <Input
          variant="plain"
          type="search"
          aria-label="Search catalogs"
          placeholder="Search by name, service, or city…"
          value={filters.query}
          onChange={(e) => change({ ...filters, query: e.target.value })}
        />
      </label>
      <div className="discovery-controls">
        {kind !== "venues" && (
          <label className="discovery-pill" data-set={!!filters.event}>
            <Icon name="spark" size={17} />
            {filters.event || "Any event"}
            <Icon name="chevron" size={14} />
            <Select
              variant="plain"
              value={filters.event}
              aria-label="Event type"
              onChange={(e) => change({ ...filters, event: e.target.value })}
            >
              <option value="">Any event</option>
              {EVENT_TYPES.map((event) => (
                <option key={event}>{event}</option>
              ))}
            </Select>
          </label>
        )}
        {hasGuests && (
          <Button
            variant="plain"
            className="discovery-pill"
            data-set={!!filters.guests}
            onClick={() => {
              setError("");
              setField("guests");
            }}
          >
            <Icon name="users" size={17} />
            {filters.guests
              ? filters.guests.toLocaleString() + " guests"
              : "Guests"}
            <Icon name="chevron" size={14} />
          </Button>
        )}
        {hasBudget && (
          <Button
            variant="plain"
            className="discovery-pill"
            data-set={!!filters.budget}
            onClick={() => {
              setError("");
              setField("budget");
            }}
          >
            <Icon name="card" size={17} />
            {filters.budget ? money(filters.budget * 100) : "Budget"}
            <Icon name="chevron" size={14} />
          </Button>
        )}
      </div>
      {field && (
        <Dialog
          title={guests ? "How many guests?" : "What’s your budget?"}
          className="discovery-dialog discovery-amount"
          onClose={() => setField(null)}
          initialFocus={input}
        >
          <form
            className="discovery-body"
            onSubmit={(e) => {
              e.preventDefault();
              const text = input.current!.value.trim();
              const n = Number(text.replaceAll(",", ""));

              if (
                text &&
                (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text) || n < 1 || n > max)
              ) {
                setError(
                  "Enter a whole number from 1 to " +
                    max.toLocaleString() +
                    ".",
                );
                input.current!.focus();

                return;
              }

              change({ ...filters, [field]: n });
              setField(null);
            }}
          >
            <p>
              {guests
                ? kind === "packages"
                  ? "Estimates include published extra guest rates."
                  : "Show venues with room for everyone."
                : kind === "services"
                  ? "Filter by the listed starting price or unit rate."
                  : "Show prices within your maximum budget."}
            </p>
            <label>
              {guests ? "Number of guests" : "Maximum budget (₱)"}
              <Input
                ref={input}
                defaultValue={filters[field] || ""}
                inputMode="numeric"
                placeholder={guests ? "100" : "150,000"}
                aria-invalid={!!error}
                onChange={() => setError("")}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <Button type="submit">Apply</Button>
            {!!filters[field] && (
              <Button
                variant="plain"
                onClick={() => {
                  change({ ...filters, [field]: 0 });
                  setField(null);
                }}
              >
                Clear {field}
              </Button>
            )}
          </form>
        </Dialog>
      )}
    </div>
  );
}
