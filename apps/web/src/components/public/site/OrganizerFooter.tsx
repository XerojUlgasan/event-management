import type { BusinessInformation } from "@event-management/contracts/business-information";
import { useMemo } from "react";
import { organizerBusinessDetails } from "../../../lib/services/organizers/branding";
import { useOrganizerBrand } from "../../../lib/services/organizers/use-organizer-brand";
import { BusinessInformationFooter } from "./BusinessInformationFooter";
import { OrganizerIdentity } from "./OrganizerIdentity";

export function OrganizerFooter({
  slug,
  fallbackName,
  information,
}: {
  slug: string;
  fallbackName: string;
  information: BusinessInformation | null;
}) {
  const defaults = useMemo(
    () => organizerBusinessDetails(information),
    [information],
  );

  const brand = useOrganizerBrand(slug, fallbackName, defaults);

  return (
    <BusinessInformationFooter
      information={information}
      organizer={{
        slug,
        name: brand.name,
        details: brand,
        identity: <OrganizerIdentity slug={slug} fallbackName={fallbackName} />,
      }}
    />
  );
}
