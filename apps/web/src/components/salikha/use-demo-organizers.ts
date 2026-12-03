import { useSyncExternalStore } from "react";
import { seedOrganizers } from "../../demo/salikha/organizers";
import {
  getDemoOrganizers,
  subscribeDemoOrganizers,
} from "../../lib/services/salikha/organizers";

export function useDemoOrganizers() {
  return useSyncExternalStore(
    subscribeDemoOrganizers,
    getDemoOrganizers,
    () => seedOrganizers,
  );
}
