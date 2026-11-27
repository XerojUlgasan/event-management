import { useOrganizerBrand } from "../../../lib/services/organizers/use-organizer-brand";

export function OrganizerDescription({
  slug,
  fallbackName,
  fallbackDescription,
}: {
  slug: string;
  fallbackName: string;
  fallbackDescription: string;
}) {
  const { description } = useOrganizerBrand(slug, fallbackName);

  return (
    <p className="organizer-intro">{description || fallbackDescription}</p>
  );
}
