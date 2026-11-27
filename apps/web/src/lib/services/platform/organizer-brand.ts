type OrganizerBrand = {
  name: string;
  logoUrl: string | null;
  primary: string;
  secondary: string;
  tertiary: string;
};

// The storefront branch supplies this module when the V3 routes are integrated.
const providers = import.meta.glob<{
  getOrganizerBrand: (
    slug: string,
    fallbackName?: string,
  ) => OrganizerBrand | null;
}>("../organizers/branding.ts", { eager: true });

export function platformOrganizerBrand(
  slug: string,
  fallbackName?: string,
): OrganizerBrand | null {
  try {
    return (
      providers["../organizers/branding.ts"]?.getOrganizerBrand(
        slug,
        fallbackName,
      ) ?? null
    );
  } catch {
    return null;
  }
}
