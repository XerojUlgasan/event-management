import "../../../../styles/workspaces/organizer/inquiry-inline-planning.css";
import { useState, useEffect } from "react";
import {
  Button,
  Input,
  FormField,
  CatalogThumbnail,
} from "@event-management/ui";
import { getInquiryCatalog } from "../../../../lib/data/booking-requests/organizer-operations";
import { catalogMediaSrc } from "../../../../lib/data/catalog/media";
import { formatClockTime } from "../../../../lib/utils/formatting/dates";

export const durations = [2, 3, 4, 6];

const quickTimes = {
  start: ["09:00", "12:00", "15:00", "18:00"],
  end: ["12:00", "15:00", "18:00", "21:00"],
};

export function endAfter(start: string, hours: number) {
  const [hour, minute] = start.split(":");

  return `${String((Number(hour) + hours) % 24).padStart(2, "0")}:${minute}`;
}

export function ClockField({
  field,
  value,
  readOnly,
  dateLabel,
  error,
  onChange,
}: {
  field: "start" | "end";
  value: string;
  readOnly: boolean;
  dateLabel?: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  const label = field === "start" ? "Start time" : "End time";

  return (
    <div className="inquiry-inline-clock">
      {dateLabel && <span className="planning-clock-date">{dateLabel}</span>}
      <FormField label={label} error={error}>
        {(props) => (
          <Input
            {...props}
            type="time"
            name={field}
            autoComplete="off"
            value={value}
            readOnly={readOnly}
            onChange={(event) => onChange(event.currentTarget.value)}
          />
        )}
      </FormField>
      {!readOnly && (
        <div
          className="inquiry-inline-options"
          role="group"
          aria-label={`Quick ${label.toLowerCase()}`}
        >
          {quickTimes[field].map((time) => (
            <Button
              key={time}
              size="small"
              variant="secondary"
              aria-pressed={time === value}
              onClick={() => onChange(time)}
            >
              {dateLabel !== undefined
                ? formatClockTime(time).replace(":00", "")
                : formatClockTime(time)}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CatalogExamples({
  organizerId,
  inquiryId,
  kind,
}: {
  organizerId: string;
  inquiryId: string;
  kind: "venue" | "service" | "package";
}) {
  const [photos, setPhotos] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    getInquiryCatalog(organizerId, inquiryId, kind, "").then(
      ({ items }) => {
        if (active)
          setPhotos(
            items
              .flatMap(({ photoUrl }) => (photoUrl ? [photoUrl] : []))
              .slice(0, 2),
          );
      },
      () => undefined,
    );

    return () => {
      active = false;
    };
  }, [organizerId, inquiryId, kind]);

  return (
    <span className="inquiry-inline-examples" aria-hidden="true">
      {photos.map((photo, index) => (
        <CatalogThumbnail key={index} src={catalogMediaSrc(photo)} />
      ))}
    </span>
  );
}
