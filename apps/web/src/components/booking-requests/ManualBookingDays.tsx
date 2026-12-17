import {
  Button,
  Dialog,
  FormField,
  Input,
  Select,
  Textarea,
} from "@event-management/ui";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  getPackages,
  type PublicPackage,
} from "../../lib/data/catalog/packages";
import {
  earliestSelectableEventDate,
  maxInquiryDates,
} from "../../lib/utils/booking-requests/booking-dates";
import { newManualDay, type ManualDay } from "./manual-booking-days";
import { CatalogPicker } from "../catalog/CatalogPicker";
import { BookingAddonServicePickerDialog } from "./BookingAddonServicePickerDialog";

async function loadPackages(search: string, cursor?: string) {
  const page = await getPackages({ search, cursor, forBookingRequest: true });

  return { items: page.packages, nextCursor: page.nextCursor };
}

export function ManualBookingDays({
  days,
  onChange,
  venues,
  venueError,
}: {
  days: ManualDay[];
  onChange: (days: ManualDay[]) => void;
  venues: { id: string; name: string }[];
  venueError?: string;
}) {
  const [picker, setPicker] = useState<{
    key: string;
    kind: "package" | "service";
  } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const selected = days.find((day) => day.key === picker?.key);

  const update = (key: string, changes: Partial<ManualDay>) =>
    onChange(
      days.map((day) => (day.key === key ? { ...day, ...changes } : day)),
    );

  return (
    <>
      {days.map((day, index) => (
        <fieldset key={day.key} className="booking-wide">
          <legend>Event day {index + 1}</legend>
          <div className="booking-fields">
            <FormField
              label="Event date"
              error={day.date ? undefined : "A date is required."}
            >
              {(props) => (
                <Input
                  {...props}
                  type="date"
                  required
                  min={earliestSelectableEventDate()}
                  value={day.date}
                  onChange={(event) =>
                    update(day.key, { date: event.target.value })
                  }
                />
              )}
            </FormField>
            <FormField label="Guest count (optional)">
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min={1}
                  max={2147483647}
                  step={1}
                  value={day.guestCount}
                  onChange={(event) =>
                    update(day.key, { guestCount: event.target.value })
                  }
                />
              )}
            </FormField>
            <FormField label="Venue (optional)">
              {(props) => (
                <Select
                  {...props}
                  value={day.venue?.id ?? ""}
                  onChange={(event) =>
                    update(day.key, {
                      venue:
                        venues.find(
                          (venue) => venue.id === event.target.value,
                        ) ?? null,
                    })
                  }
                >
                  <option value="">No venue selected</option>
                  {day.venue &&
                    !venues.some((venue) => venue.id === day.venue?.id) && (
                      <option value={day.venue.id}>
                        {day.venue.name} (unavailable)
                      </option>
                    )}
                  {venues.map((venue) => (
                    <option key={venue.id} value={venue.id}>
                      {venue.name}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <FormField label="Day notes (optional)" className="booking-wide">
              {(props) => (
                <Textarea
                  {...props}
                  value={day.notes}
                  maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                  onChange={(event) =>
                    update(day.key, { notes: event.target.value })
                  }
                />
              )}
            </FormField>
            {venueError && <p role="alert">{venueError}</p>}
            <div>
              <p>Package: {day.package?.name ?? "None"}</p>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPicker({ key: day.key, kind: "package" })}
              >
                Choose package
              </Button>
              {day.package && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => update(day.key, { package: null })}
                >
                  Remove package
                </Button>
              )}
            </div>
            <div className="booking-wide">
              <h4>Services</h4>
              {day.services.map(({ service, hours, notes }) => (
                <div key={service.id}>
                  <FormField
                    label={`Requested hours for ${service.name} (optional)`}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        type="number"
                        min={1}
                        max={MAX_BOOKING_ADDON_HOURS}
                        step={1}
                        value={hours}
                        onChange={(event) =>
                          update(day.key, {
                            services: day.services.map((entry) =>
                              entry.service.id === service.id
                                ? { ...entry, hours: event.target.value }
                                : entry,
                            ),
                          })
                        }
                      />
                    )}
                  </FormField>
                  <FormField label={`Notes for ${service.name} (optional)`}>
                    {(props) => (
                      <Textarea
                        {...props}
                        value={notes}
                        maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                        onChange={(event) =>
                          update(day.key, {
                            services: day.services.map((entry) =>
                              entry.service.id === service.id
                                ? { ...entry, notes: event.target.value }
                                : entry,
                            ),
                          })
                        }
                      />
                    )}
                  </FormField>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      update(day.key, {
                        services: day.services.filter(
                          (entry) => entry.service.id !== service.id,
                        ),
                      })
                    }
                  >
                    Remove {service.name}
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="secondary"
                disabled={day.services.length >= MAX_BOOKING_ADDON_SERVICES}
                onClick={() => setPicker({ key: day.key, kind: "service" })}
              >
                Add service
              </Button>
            </div>
            {days.length > 1 && (
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  onChange(days.filter((entry) => entry.key !== day.key))
                }
              >
                Remove day {index + 1}
              </Button>
            )}
          </div>
        </fieldset>
      ))}
      <Button
        type="button"
        variant="secondary"
        disabled={days.length >= maxInquiryDates}
        onClick={() => onChange([...days, newManualDay()])}
      >
        Add another day
      </Button>
      {picker?.kind === "package" &&
        selected &&
        createPortal(
          <Dialog
            title="Choose a package"
            onClose={() => setPicker(null)}
            initialFocus={searchRef}
            className="pe-reference-picker"
          >
            <CatalogPicker
              plural="packages"
              searchRef={searchRef}
              loadPage={loadPackages}
              selectedId={selected.package?.id}
              onSelect={(item) => {
                update(selected.key, { package: item });
                setPicker(null);
              }}
            />
          </Dialog>,
          document.body,
        )}
      {picker?.kind === "service" && selected && (
        <BookingAddonServicePickerDialog
          onClose={() => setPicker(null)}
          isItemSelected={(service) =>
            selected.services.some(
              (entry) =>
                entry.service.id.toLowerCase() === service.id.toLowerCase(),
            )
          }
          onSelect={(service) => {
            if (
              !selected.services.some(
                (entry) =>
                  entry.service.id.toLowerCase() === service.id.toLowerCase(),
              ) &&
              selected.services.length < MAX_BOOKING_ADDON_SERVICES
            )
              update(selected.key, {
                services: [
                  ...selected.services,
                  { service, hours: "", notes: "" },
                ],
              });
          }}
        />
      )}
    </>
  );
}
