import type { PackageContent } from "@event-management/contracts/catalog";
import type { ServiceContent } from "@event-management/contracts/catalog";

export function validatePackageDetails(
  content: PackageContent,
): string | undefined {
  if (!content.name.trim()) return "Enter a package name.";

  if (
    !Number.isInteger(content.maxGuests) ||
    content.maxGuests < 1 ||
    content.maxGuests > 2147483647
  )
    return "Enter a positive whole number of guests.";

  if (
    !Number.isInteger(content.price.amountMinor) ||
    content.price.amountMinor < 1 ||
    content.price.amountMinor > 2147483647 ||
    content.price.amountMinor % 100 !== 0
  )
    return "Enter a positive whole peso package price.";

  if (content.durationMinutes != null && content.durationMinutes < 1)
    return "Duration must be a positive whole number of minutes.";

  if (
    content.defaultDownPaymentMinor != null &&
    (!Number.isInteger(content.defaultDownPaymentMinor) ||
      content.defaultDownPaymentMinor < 0)
  )
    return "Down payment must be a non-negative whole number of centavos.";

  for (const inclusion of content.contents?.inclusions ?? []) {
    if (inclusion.type === "item" && !inclusion.name.trim())
      return "Every included item needs a name.";

    if (inclusion.type === "note" && !inclusion.text.trim())
      return "Every note needs text.";

    if (inclusion.type === "service" && !inclusion.service_id)
      return "Choose a service for every service inclusion.";
  }

  if (content.contents?.exclusions.some((exclusion) => !exclusion.trim()))
    return "Fill in or remove every empty exclusion.";

  if (content.addons?.some((addon) => !addon.label.trim()))
    return "Every add-on needs a name.";

  for (const unit of ["guest", "hour"] as const)
    if (
      (content.addons ?? []).filter((addon) => addon.unit === unit).length > 1
    )
      return `Only one per-${unit} add-on is allowed`;
}

export function validateServiceDetails(
  content: ServiceContent,
): string | undefined {
  if (!content.name.trim()) return "Enter a service name.";

  if (!content.description.trim()) return "Enter a catalog description.";
}
