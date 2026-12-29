import type { BookingQuotation } from "@event-management/contracts/quotations";
import type { PriceLine } from "@event-management/ui";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";

export function quotationPaymentLines(quote: BookingQuotation): PriceLine[] {
  const { downPaymentMinor, payment, totalAmountMinor } = quote;
  const rows: PriceLine[] = [
    {
      id: "payment",
      label: "Down payment",
      value:
        downPaymentMinor === null
          ? "None required"
          : formatQuotationMoney(downPaymentMinor),
    },
  ];

  if (payment?.appliedCreditMinor)
    rows.push({
      id: "credit",
      label: "Previous payments applied",
      value: formatQuotationMoney(payment.appliedCreditMinor),
    });

  if (payment?.paidMinor)
    rows.push({
      id: "paid",
      label: "Paid on this quotation",
      value: formatQuotationMoney(payment.paidMinor),
    });

  if (payment?.required)
    rows.push({
      id: "deposit-due",
      label: "Down payment still due",
      value: formatQuotationMoney(payment.dueMinor),
    });

  rows.push({
    id: "balance",
    label: payment?.dueMinor
      ? "Balance after down payment"
      : "Remaining balance",
    value: formatQuotationMoney(
      payment?.balanceMinor ?? totalAmountMinor - (downPaymentMinor ?? 0),
    ),
  });

  if (payment?.unappliedMinor)
    rows.push({
      id: "unapplied-payment",
      label: "Previous payments awaiting review",
      value: formatQuotationMoney(payment.unappliedMinor),
    });

  if (payment?.excessMinor)
    rows.push({
      id: "excess-payment",
      label: "Overpayment for review",
      value: formatQuotationMoney(payment.excessMinor),
    });

  return rows;
}
