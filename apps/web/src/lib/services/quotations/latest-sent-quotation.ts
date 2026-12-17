import {
  getQuotations,
  type Quotation,
} from "../../data/quotations/quotations";

/** Resolve the current delivered offer for one event day. */
export async function getLatestSentQuotation(
  bookingId: string,
  admin: boolean,
  eventDayId: string,
  load = getQuotations,
): Promise<Quotation | null> {
  const { currentOffer } = await load(bookingId, admin, { eventDayId });

  return currentOffer?.eventDayId === eventDayId ? currentOffer : null;
}
