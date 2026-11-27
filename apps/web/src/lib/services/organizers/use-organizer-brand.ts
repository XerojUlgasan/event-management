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
