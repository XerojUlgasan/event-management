import type { NavKey } from "../../app/navigation-types";

export const adminNav: NavKey[] = [
  "Overview",
  "Bookings",
  "Messages",
  "Customers",
  "Packages",
  "Services",
  "Showcases",
  "BusinessInformation",
  "AI",
];

export const adminDemoPages: ReadonlySet<NavKey> = new Set([
  "Overview",
  "Calendar",
  "Inventory",
  "Operations",
  "Reports",
]);
