import { Brand } from "@event-management/ui";
import { useOrganizerBrand } from "../../../lib/services/organizers/use-organizer-brand";

export function OrganizerIdentity({
  slug,
  fallbackName,
}: {
  slug: string;
  fallbackName?: string;
}) {
  const brand = useOrganizerBrand(slug, fallbackName);

  return (
    <span className="organizer-identity">
      {brand.logoUrl ? <img src={brand.logoUrl} alt="" /> : null}
      {slug === "amac" && !brand.logoUrl && brand.name === "Styled by AMAC" ? (
        <Brand />
      ) : (
        <span>{brand.name}</span>
      )}
    </span>
  );
}
