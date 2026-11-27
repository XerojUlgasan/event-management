import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  getSavedOrganizerBrand,
  parseOrganizerBrand,
  subscribeToOrganizerBrand,
  type OrganizerBusinessDetails,
  type OrganizerSlug,
} from "./branding";

export function useOrganizerBrand(
  slug: OrganizerSlug,
  fallbackName?: string,
  details?: Partial<OrganizerBusinessDetails>,
) {
  const subscribe = useCallback(
    (change: () => void) => subscribeToOrganizerBrand(slug, change),
    [slug],
  );

  const snapshot = useCallback(() => getSavedOrganizerBrand(slug), [slug]);

  const stored = useSyncExternalStore(subscribe, snapshot, () => null);

  return useMemo(
    () => parseOrganizerBrand(stored, slug, fallbackName, details),
    [stored, slug, fallbackName, details],
  );
}

/** For client-mounted dialogs shared by organizer and legacy documents. */
export function usePageOrganizerBrand(organizer?: string) {
  const marker =
    typeof document === "undefined"
      ? null
      : document.querySelector<HTMLMetaElement>(
          'meta[name="organizer-branding"]',
        );
  const slug = organizer ?? marker?.content;
  const brand = useOrganizerBrand(slug ?? "amac", marker?.dataset.fallbackName);

  return { slug, name: slug ? brand.name : "Styled by AMAC" };
}
