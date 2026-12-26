import { MAX_QUOTATION_DESCRIPTION_LENGTH } from "@event-management/contracts/quotations";
import {
  Button,
  FormField,
  Input,
  PriceSummaryCard,
  Select,
  Textarea,
} from "@event-management/ui";
import { quoteMoney } from "./QuoteLine";

export type QuotationSettings = {
  requiredPayment: boolean;
  paymentType: "percentage" | "fixed";
  paymentValue: string;
  expiry: string;
  terms: string;
};

export function QuotationSendSummary({
  settings,
  dayCount,
  total,
  due,
  busy,
  canSend,
  onChange,
  onSend,
}: {
  settings: QuotationSettings;
  dayCount: number;
  total: number;
  due: number;
  busy: boolean;
  canSend: boolean;
  onChange: (patch: Partial<QuotationSettings>) => void;
  onSend: () => void;
}) {
  const { requiredPayment, paymentType, paymentValue, expiry, terms } =
    settings;

  return (
    <PriceSummaryCard
      title={`Booking total · ${dayCount} ${dayCount === 1 ? "day" : "days"}`}
      className="booking-side-summary quotation-send-summary"
      action={
        <Button pending={busy} disabled={!canSend} onClick={onSend}>
          Send quotation
        </Button>
      }
    >
      <strong className="booking-summary-total">{quoteMoney(total)}</strong>
      <fieldset disabled={busy} className="quotation-send-fields">
        <label className="booking-quote-check">
          <Input
            variant="plain"
            type="checkbox"
            checked={requiredPayment}
            onChange={(event) =>
              onChange({ requiredPayment: event.target.checked })
            }
          />
          Require down payment
        </label>
        {requiredPayment && (
          <>
            <div className="booking-quote-payment">
              <FormField label="Unit">
                {(field) => (
                  <Select
                    {...field}
                    value={paymentType}
                    onChange={(event) => {
                      onChange({
                        paymentType:
                          event.target.value === "fixed"
                            ? "fixed"
                            : "percentage",
                        paymentValue: "",
                      });
                    }}
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed">Pesos (₱)</option>
                  </Select>
                )}
              </FormField>
              <FormField
                label={
                  paymentType === "percentage" ? "Percentage (%)" : "Amount (₱)"
                }
              >
                {(field) => (
                  <Input
                    {...field}
                    inputMode="decimal"
                    value={paymentValue}
                    onChange={(event) =>
                      onChange({ paymentValue: event.target.value })
                    }
                  />
                )}
              </FormField>
            </div>
            <div className="bq-bill" aria-live="polite">
              <div className="bq-row">
                Down payment <b>{quoteMoney(due)}</b>
              </div>
              <div className="bq-row">
                Remaining balance <b>{quoteMoney(total - due)}</b>
              </div>
            </div>
          </>
        )}
        <FormField label="Valid for">
          {(field) => (
            <Select
              {...field}
              value={expiry}
              onChange={(event) => onChange({ expiry: event.target.value })}
            >
              <option value="1">1 day</option>
              <option value="3">3 days</option>
              <option value="7">1 week</option>
              <option value="14">2 weeks</option>
              <option value="21">3 weeks</option>
              <option value="">No expiry</option>
            </Select>
          )}
        </FormField>
        <FormField label="Terms">
          {(field) => (
            <Textarea
              {...field}
              rows={3}
              maxLength={MAX_QUOTATION_DESCRIPTION_LENGTH}
              value={terms}
              onChange={(event) => onChange({ terms: event.target.value })}
            />
          )}
        </FormField>
      </fieldset>
      {canSend || (
        <p className="planning-muted">
          Confirm requested days and save pricing for every day before sending.
        </p>
      )}
    </PriceSummaryCard>
  );
}
