import { Button, FormField, Input, Select } from "@event-management/ui";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import type { OrganizerCatalogItem } from "@event-management/contracts/organizer-catalog";

export type ServiceChangeDraft = {
  op: "add" | "update" | "remove";
  target: string;
  hours: string;
  pax: string;
  editAddons: boolean;
  addons: Record<string, string>;
};

export const emptyServiceChange = (): ServiceChangeDraft => ({
  op: "add",
  target: "",
  hours: "",
  pax: "",
  editAddons: false,
  addons: {},
});

export function CustomerServiceChangeFields({
  day,
  catalog,
  changes,
  onChange,
}: {
  day: BookingEventDay;
  catalog: OrganizerCatalogItem[];
  changes: ServiceChangeDraft[];
  onChange: (changes: ServiceChangeDraft[]) => void;
}) {
  function update(index: number, patch: Partial<ServiceChangeDraft>) {
    onChange(
      changes.map((change, at) =>
        at === index ? { ...change, ...patch } : change,
      ),
    );
  }

  return (
    <div>
      {changes.map((change, index) => {
        const service =
          change.op === "add"
            ? catalog.find((item) => item.id === change.target)
            : day.services.find((item) => item.serviceLineId === change.target);

        const addons = (
          service &&
          ("serviceAddons" in service
            ? service.serviceAddons
            : "addons" in service
              ? service.addons
              : undefined)
        )?.filter((addon) => addon.unit === "item");

        return (
          <fieldset key={index} data-service-index={index}>
            <legend>Service change {index + 1}</legend>
            <FormField label="Action">
              {(props) => (
                <Select
                  {...props}
                  value={change.op}
                  onChange={(event) =>
                    update(index, {
                      ...emptyServiceChange(),
                      op: event.target.value as ServiceChangeDraft["op"],
                    })
                  }
                >
                  <option value="add">Add service</option>
                  <option value="update">Update service</option>
                  <option value="remove">Remove service</option>
                </Select>
              )}
            </FormField>
            <FormField label="Service">
              {(props) => (
                <Select
                  {...props}
                  data-service-field="target"
                  value={change.target}
                  onChange={(event) => {
                    const target = event.target.value;

                    const selected =
                      change.op === "add"
                        ? undefined
                        : day.services.find(
                            (item) => item.serviceLineId === target,
                          );

                    update(index, {
                      target,
                      editAddons: false,
                      addons: Object.fromEntries(
                        (selected?.addonQuantities ?? [])
                          .filter((addon) =>
                            selected?.addons?.some(
                              (entry) =>
                                entry.id === addon.addonId &&
                                entry.unit === "item",
                            ),
                          )
                          .map((addon) => [
                            addon.addonId,
                            String(addon.quantity),
                          ]),
                      ),
                    });
                  }}
                >
                  <option value="">Choose a service</option>
                  {change.op === "add"
                    ? catalog.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))
                    : day.services
                        .filter((item) => item.serviceLineId)
                        .map((item) => (
                          <option
                            key={item.serviceLineId}
                            value={item.serviceLineId}
                          >
                            {item.name}
                          </option>
                        ))}
                </Select>
              )}
            </FormField>
            {change.op !== "remove" && (
              <>
                <FormField label="Requested hours (optional)">
                  {(props) => (
                    <Input
                      {...props}
                      data-service-field="hours"
                      type="number"
                      min="0.01"
                      step="any"
                      value={change.hours}
                      onChange={(event) =>
                        update(index, { hours: event.target.value })
                      }
                    />
                  )}
                </FormField>
                <FormField label="Requested guests (optional)">
                  {(props) => (
                    <Input
                      {...props}
                      data-service-field="pax"
                      type="number"
                      min="1"
                      step="1"
                      value={change.pax}
                      onChange={(event) =>
                        update(index, { pax: event.target.value })
                      }
                    />
                  )}
                </FormField>
                {!!addons?.length && (
                  <>
                    <label>
                      <Input
                        variant="plain"
                        type="checkbox"
                        checked={change.editAddons}
                        onChange={(event) =>
                          update(index, { editAddons: event.target.checked })
                        }
                      />{" "}
                      Change add-ons
                    </label>
                    {change.editAddons && (
                      <p>
                        Enter 0 or leave a quantity blank to remove that add-on.
                      </p>
                    )}
                    {change.editAddons &&
                      addons.map((addon) => (
                        <FormField
                          key={addon.id}
                          label={`${addon.label} quantity`}
                        >
                          {(props) => (
                            <Input
                              {...props}
                              data-service-field="addon"
                              type="number"
                              min="0"
                              step="1"
                              value={change.addons[addon.id] ?? ""}
                              onChange={(event) =>
                                update(index, {
                                  addons: {
                                    ...change.addons,
                                    [addon.id]: event.target.value,
                                  },
                                })
                              }
                            />
                          )}
                        </FormField>
                      ))}
                  </>
                )}
              </>
            )}
            <Button
              variant="link"
              onClick={() => onChange(changes.filter((_, at) => at !== index))}
            >
              Remove this change
            </Button>
          </fieldset>
        );
      })}
      <Button
        variant="secondary"
        data-add-service
        onClick={() => onChange([...changes, emptyServiceChange()])}
      >
        Add another change
      </Button>
    </div>
  );
}
