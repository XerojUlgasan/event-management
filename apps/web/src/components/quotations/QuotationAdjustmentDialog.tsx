import { useRef, useState, type SubmitEvent } from "react";
import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import {
  MAX_QUOTATION_AMOUNT_MINOR,
  MAX_QUOTATION_DESCRIPTION_LENGTH,
  type ManualQuotationItem,
} from "@event-management/contracts/quotations";
import { Button, Dialog, FormField, Input, Select } from "@event-management/ui";
import { quotationItemAmount } from "../../lib/data/quotations/quote-arrangements";
import {
  centavosToPesos,
  formatPesosFromMinor,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";

export function quoteDayLabel(day: EventScope["days"][number], index: number) {
  return `Day ${index + 1} · ${bookingDate(day.date)}`;
}

export function QuotationAdjustmentDialog({
  line,
  original,
  days,
  total,
  incomplete,
  onClose,
  onSave,
  onRemove,
}: {
  line: ManualQuotationItem;
  original?: ManualQuotationItem;
  days: EventScope["days"];
  total: number;
  incomplete: boolean;
  onClose: () => void;
  onSave: (item: ManualQuotationItem) => void;
  onRemove: () => void;
}) {
  const [eventDayId, setEventDayId] = useState(line.eventDayId ?? "");
  const [direction, setDirection] = useState(line.direction);
  const [description, setDescription] = useState(line.description);
  const [amount, setAmount] = useState(
    line.amountMinor ? String(centavosToPesos(line.amountMinor)) : "",
  );
  const descriptionInput = useRef<HTMLInputElement>(null);
  const amountMinor = pesosToCentavos(Number(amount));
  const validAmount =
    Number.isSafeInteger(amountMinor) &&
    amountMinor > 0 &&
    amountMinor <= MAX_QUOTATION_AMOUNT_MINOR;

  const validDay = !eventDayId || days.some((day) => day.id === eventDayId);

  const projected =
    total -
    (original ? quotationItemAmount(original) : 0) +
    (direction === "deduct" ? -amountMinor : amountMinor);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!description.trim() || !validAmount || !validDay) return;

    onSave({
      ...line,
      eventDayId: eventDayId || null,
      amountMinor,
      description: description.trim(),
      direction,
      kind:
        original?.direction === direction
          ? original.kind
          : direction === "deduct"
            ? "deduction"
            : "addition",
    });
  }

  return (
    <Dialog
      title={original ? "Edit fee or discount" : "Add fee or discount"}
      onClose={onClose}
      initialFocus={descriptionInput}
      className="quote-adjustment-dialog"
    >
      <form className="quotation-stack" onSubmit={submit}>
        <FormField label="Applies to">
          {(props) => (
            <Select
              {...props}
              value={eventDayId}
              onChange={(event) => setEventDayId(event.target.value)}
            >
              <option value="">Whole booking</option>
              {!validDay && (
                <option value={eventDayId}>Removed event day</option>
              )}
              {days.map((day, index) => (
                <option key={day.id} value={day.id}>
                  {quoteDayLabel(day, index)}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        <FormField label="Item type">
          {(props) => (
            <Select
              {...props}
              value={direction}
              onChange={(event) =>
                setDirection(event.target.value === "deduct" ? "deduct" : "add")
              }
            >
              <option value="add">Fee</option>
              <option value="deduct">Discount</option>
            </Select>
          )}
        </FormField>
        <FormField label="Description">
          {(props) => (
            <Input
              {...props}
              ref={descriptionInput}
              required
              maxLength={MAX_QUOTATION_DESCRIPTION_LENGTH}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          )}
        </FormField>
        <FormField label="Amount (PHP)">
          {(props) => (
            <Input
              {...props}
              required
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              max={centavosToPesos(MAX_QUOTATION_AMOUNT_MINOR)}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          )}
        </FormField>
        <div className="quote-line quote-projection">
          <span>New quote total</span>
          <output aria-live="polite">
            {incomplete
              ? "Incomplete"
              : validAmount
                ? formatPesosFromMinor(projected)
                : "—"}
          </output>
        </div>
        <div className="quote-controls">
          {original && (
            <Button type="button" variant="plain" onClick={onRemove}>
              Remove item
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!description.trim() || !validAmount || !validDay}
          >
            {original ? "Save changes" : "Add item"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
