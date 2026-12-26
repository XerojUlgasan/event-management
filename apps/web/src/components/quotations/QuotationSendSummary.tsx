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
  expiry: string;
  terms: string;
};

export function QuotationSendSummary({
  settings,
  dayCount,
  total,
  due,
  busy,
  blockers,
  onChange,
}: {
  settings: QuotationSettings;
  dayCount: number;
  total: number;
  due: number;
  busy: boolean;
  blockers: { date: string; reason: string }[];
  onChange: (patch: Partial<QuotationSettings>) => void;
}) {
  const { requiredPayment, paymentType, paymentValue, expiry } = settings;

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
            <div className="bq-bill" aria-live="polite">
              <div className="bq-row">
                Down payment <b>{formatQuotationMoney(due)}</b>
              </div>
              <div className="bq-row">
                Remaining balance <b>{formatQuotationMoney(total - due)}</b>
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
