import { useEffect, useState } from "react";
import { Button } from "@event-management/ui";
import type {
  InquiryWorkflow,
  ReplacementSelections as Selections,
} from "@event-management/contracts/inquiry-workflow";
import { getInquiryWorkflow } from "../../../../lib/data/booking-requests/inquiry-workflow";
import { InquiryCatalogDialog } from "./InquiryCatalogDialog";

type Day = InquiryWorkflow["days"][number];

export function ReplacementSelections({
  organizerId,
  inquiryId,
  dayId,
  onChange,
  disabled,
}: {
  organizerId: string;
  inquiryId: string;
  dayId: string;
  onChange: (value: Selections) => void;
  disabled: boolean;
}) {
  const [day, setDay] = useState<Day>();
  const [failed, setFailed] = useState(false);
  const [pick, setPick] = useState<"venue" | "package" | "service">();
  const [changes, setChanges] = useState<Selections>({});
  useEffect(() => {
    let active = true;
    void getInquiryWorkflow(organizerId, inquiryId).then(
      (workflow) => {
        if (!active) return;

        const source = workflow.days.find((row) => row.id === dayId);

        setDay(source);
        setFailed(!source);
      },
      () => {
        if (active) setFailed(true);
      },
    );

    return () => {
      active = false;
    };
  }, [organizerId, inquiryId, dayId]);

  function update(next: Day, patch: Selections) {
    setDay(next);
    setPick(undefined);
    const value = { ...changes, ...patch };
    setChanges(value);
    onChange(value);
  }

  const picker = { organizerId, inquiryId, onClose: () => setPick(undefined) };

  return (
    <details className="replacement-selections">
      <summary>Venue, package and services</summary>
      {failed ? (
        <p role="alert">Could not load selections. Reopen to retry.</p>
      ) : !day ? (
        <p>Loading selections…</p>
      ) : (
        <>
          <p>
            Keep the current selections or choose changes agreed with the
            customer.
          </p>
          <div>
            Venue · {day.venueName || "None"}{" "}
            <Button
              disabled={disabled}
              variant="link"
              onClick={() => setPick("venue")}
            >
              Choose venue
            </Button>
          </div>
          <div>
            Package · {day.packageName || "None"}{" "}
            <Button
              disabled={disabled}
              variant="link"
              onClick={() => setPick("package")}
            >
              Choose package
            </Button>
          </div>
          <div>
            Services ·{" "}
            {day.services.map((service) => service.name).join(", ") || "None"}{" "}
            <Button
              disabled={disabled}
              variant="link"
              onClick={() => setPick("service")}
            >
              Choose services
            </Button>
          </div>
          {pick === "service" ? (
            <InquiryCatalogDialog
              {...picker}
              dayLabel="Replacement day"
              daySelection={{
                kind: "service",
                selectedIds: day.services.map((service) => service.serviceId),
                customCount: 0,
                apply: (removed, added) => {
                  const services = [
                    ...day.services.filter(
                      (service) => !removed.includes(service.serviceId),
                    ),
                    ...added.map((item) => ({
                      serviceId: item.id,
                      name: item.name,
                      requestedHours: null,
                      requestedPax: null,
                      notes: null,
                      included: false,
                    })),
                  ];

                  update(
                    { ...day, services },
                    {
                      services: services.map(
                        ({ serviceId, requestedHours, requestedPax, notes }) => ({
                          serviceId,
                          ...(requestedHours !== null && { requestedHours }),
                          ...(requestedPax != null && { requestedPax }),
                          ...(notes?.trim() && { notes }),
                        }),
                      ),
                    },
                  );
                },
              }}
            />
          ) : (
            pick && (
              <InquiryCatalogDialog
                {...picker}
                pickKind={pick}
                onSelect={(item) => {
                  if (item.kind === "venue")
                    update(
                      { ...day, venueId: item.id, venueName: item.name },
                      { venueId: item.id },
                    );

                  if (item.kind === "package")
                    update(
                      { ...day, packageId: item.id, packageName: item.name },
                      { packageId: item.id },
                    );
                }}
              />
            )
          )}
        </>
      )}
    </details>
  );
}
