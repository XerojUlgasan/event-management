import {
  FormField,
  Input,
  PriceSummaryCard,
  Select,
} from "@event-management/ui";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";

export type QuotationSettings = {
  requiredPayment: boolean;
  paymentType: "percentage" | "fixed";
  paymentValue: string;
  autoConfirm: boolean;
  applyPrevious: boolean;
  expiry: string;
  terms: string;
};

export function QuotationSendSummary({
  settings,
  dayCount,
  total,
  due,
  received,
  busy,
  blockers,
  onChange,
}: {
  settings: QuotationSettings;
  dayCount: number;
  total: number;
  due: number;
  /** Verified payments already made on this booking. */
  received: number;
  busy: boolean;
  blockers: { date: string; reason: string }[];
  onChange: (patch: Partial<QuotationSettings>) => void;
}) {
  const { requiredPayment, paymentType, paymentValue, expiry } = settings;
  const credit = settings.applyPrevious ? received : 0;
  const deposit = requiredPayment ? due : 0;
  const excess = Math.max(0, credit - total);

  return (
    <PriceSummaryCard
      title={`Booking total · ${dayCount} ${dayCount === 1 ? "day" : "days"}`}
      className="booking-side-summary quotation-send-summary"
    >
      <strong className="booking-summary-total">
        {formatQuotationMoney(total)}
      </strong>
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
                    <option value="percentage">Percentage</option>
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
            <label className="booking-quote-check">
              <Input
                variant="plain"
                type="checkbox"
                checked={settings.autoConfirm}
                onChange={(event) =>
                  onChange({ autoConfirm: event.target.checked })
                }
              />
              Automatically confirm after down payment
            </label>
          </>
        )}
        {received > 0 && (
          <label className="booking-quote-check">
            <Input
              variant="plain"
              type="checkbox"
              checked={settings.applyPrevious}
              onChange={(event) =>
                onChange({ applyPrevious: event.target.checked })
              }
            />
            Apply previous down payment ({formatQuotationMoney(received)})
          </label>
        )}
        {(requiredPayment || credit > 0) && (
          <div className="bq-bill" aria-live="polite">
            {requiredPayment && (
              <div className="bq-row">
                Down payment <b>{formatQuotationMoney(due)}</b>
              </div>
            )}
            {credit > 0 && (
              <div className="bq-row">
                Previous payment applied <b>{formatQuotationMoney(credit)}</b>
              </div>
            )}
            {requiredPayment && credit > 0 && (
              <div className="bq-row">
                Still to pay{" "}
                <b>{formatQuotationMoney(Math.max(0, due - credit))}</b>
              </div>
            )}
            <div className="bq-row">
              Remaining balance{" "}
              <b>
                {formatQuotationMoney(
                  Math.max(0, total - Math.max(deposit, credit)),
                )}
              </b>
            </div>
            {excess > 0 && (
              <p>
                {formatQuotationMoney(excess)} was paid above this total. Review
                it with the customer. Nothing is refunded automatically.
              </p>
            )}
          </div>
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
              <option value="" disabled={requiredPayment}>
                No expiry
              </option>
            </Select>
          )}
        </FormField>
      </fieldset>
      {blockers.length > 0 && (
        <ul
          className="quotation-send-blockers planning-muted"
          aria-label="Quotation blockers"
        >
          {blockers.map(({ date, reason }) => (
            <li key={`${date}:${reason}`}>
              <strong>{date}</strong> · {reason}
            </li>
          ))}
        </ul>
      )}
    </PriceSummaryCard>
  );
}
