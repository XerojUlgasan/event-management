import { useRef, useState, type SubmitEvent } from "react";
import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import {
  MAX_QUOTATION_AMOUNT_MINOR,
  MAX_QUOTATION_DESCRIPTION_LENGTH,
} from "@event-management/contracts/quotations";
import { Button, Dialog, FormField, Input, Select } from "@event-management/ui";
import {
  quotationItemAmount,
  type QuoteAdjustment,
} from "../../lib/data/quotations/quote-arrangements";
import {
  centavosToPesos,
  formatPesosFromMinor,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";
import { quoteDayLabel } from "./QuotationEventScope";

export function QuotationAdjustmentDialog({
  line,
  multipleDays,
  original,
  days,
  total,
  incomplete,
  onClose,
  onSave,
  onRemove,
}: {
  line: QuoteAdjustment;
  multipleDays: boolean;
  original?: QuoteAdjustment;
  days: EventScope["days"];
  total: number;
  incomplete: boolean;
  onClose: () => void;
  onSave: (item: QuoteAdjustment) => void;
  onRemove: () => void;
}) {
  const [eventDayIds, setEventDayIds] = useState(line.eventDayIds);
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

  const validDay = eventDayIds.every((id) => days.some((day) => day.id === id));

  const projected =
    total -
    (original ? quotationItemAmount(original) : 0) +
    (direction === "deduct" ? -amountMinor : amountMinor);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!description.trim() || !validAmount || !validDay) return;

    onSave({
      ...line,
      eventDayIds,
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
        <fieldset className="quote-coverage">
          <legend>Applies to</legend>
          <Button
            variant="secondary"
            size="small"
            aria-pressed={!eventDayIds.length}
            onClick={() => setEventDayIds([])}
          >
            Whole booking
          </Button>
          {eventDayIds
            .filter((id) => !days.some((day) => day.id === id))
            .map((id) => (
              <label key={id}>
                <Input
                  variant="plain"
                  type="checkbox"
                  checked
                  onChange={() =>
                    setEventDayIds(eventDayIds.filter((value) => value !== id))
                  }
                />{" "}
                Removed event day
              </label>
            ))}
          {days.map((day, index) => (
            <label key={day.id}>
              <Input
                variant="plain"
                type="checkbox"
                checked={eventDayIds.includes(day.id)}
                onChange={(event) =>
                  setEventDayIds(
                    event.target.checked
                      ? multipleDays
                        ? [...eventDayIds, day.id]
                        : [day.id]
                      : eventDayIds.filter((id) => id !== day.id),
                  )
                }
              />{" "}
              {quoteDayLabel(index)}
            </label>
          ))}
          {eventDayIds.length > 1 && (
            <p className="quotation-lede">
              Applied once across the selected days.
            </p>
          )}
        </fieldset>
        <FormField label="Item type">
          {(props) => (
            <Select
              {...props}
              name="direction"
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
              name="description"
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
              name="amount"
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
