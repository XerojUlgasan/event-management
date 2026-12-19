import { quotationItemAmount } from "@event-management/contracts/quotations";
import { pesosToCentavos } from "@event-management/contracts/money";
import type { StorefrontListing } from "../../data/salikha/storefront";
import type { InquirySelections } from "../salikha/storefront-intent";

type EstimateLine = {
  id: string;
  name: string;
  amount: number | null;
  included?: boolean;
};

export function bookingDayEstimate(
  { package: pkg, venue, services }: InquirySelections,
  listings: ReadonlyMap<string, StorefrontListing>,
  packageInclusions: ReadonlyMap<string, ReadonlySet<string>>,
) {
  const lines: EstimateLine[] = [];

  for (const item of [pkg, venue]) {
    if (!item) continue;

    const price = listings.get(item.id)?.pricePesos;
    lines.push({
      ...item,
      amount: price != null ? pesosToCentavos(price) : null,
    });
  }

  const included = pkg ? packageInclusions.get(pkg.id) : undefined;

  for (const service of services) {
    if (included?.has(service.id.toLowerCase())) {
      lines.push({ ...service, amount: 0, included: true });
      continue;
    }

    const item = listings.get(service.id);
    const hours = Number(service.requestedHours);
    const hourlyRate = item?.hourlyRatePesos;
    const amount =
      !item || (pkg && !included)
        ? null
        : quotationItemAmount({
            type: "service",
            fixedPriceMinor:
              item.pricePesos != null
                ? pesosToCentavos(item.pricePesos)
                : hourlyRate != null
                  ? 0
                  : null,
            includedHours: item.includedHours ?? null,
            hourlyRateMinor:
              hourlyRate != null ? pesosToCentavos(hourlyRate) : null,
            totalHours: Number.isSafeInteger(hours) && hours > 0 ? hours : null,
          });

    lines.push({ ...service, amount });
  }

  const amount = lines.reduce((total, line) => total + (line.amount ?? 0), 0);

  const safeAmount = Number.isSafeInteger(amount);

  return {
    lines,
    amount: safeAmount ? amount : 0,
    pending:
      !safeAmount ||
      !lines.length ||
      lines.some((line) => line.amount === null),
  };
}
