import type { QuotationExpirationReason } from "@event-management/contracts/quotations";

export function quotationExpirationMessage(reason: QuotationExpirationReason) {
  switch (reason) {
    case "event_day_cancelled":
      return "This quotation expired because an event day was cancelled.";
    case "event_day_moved":
      return "This quotation expired because an event day was moved.";
    case "event_day_postponed":
      return "This quotation expired because an event day was postponed.";
  }
}
