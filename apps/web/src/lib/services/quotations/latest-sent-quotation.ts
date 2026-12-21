import { getQuotations } from "../../data/quotations/quotations";

export async function getLatestSentQuotation(
  bookingId: string,
  admin: boolean,
  load = getQuotations,
) {
  const { currentOffer } = await load(bookingId, admin);

  return currentOffer?.bookingRequestId === bookingId ? currentOffer : null;
}
