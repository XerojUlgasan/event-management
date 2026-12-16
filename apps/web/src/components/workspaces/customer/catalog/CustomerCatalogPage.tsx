import { useId } from "react";
import { PageHeader, Tabs } from "@event-management/ui";
import { customerPaths } from "../../../app/routes";
import {
  navigateWorkspace,
  storefrontCustomerPath,
} from "../../../../lib/navigation/workspace-navigation";
import { PublicCatalog } from "../../../catalog/PublicCatalog";
import { CustomerCatalogDiscovery } from "./CustomerCatalogDiscovery";

export function CustomerCatalogPage({
  search,
  storefrontSlug,
}: {
  search: string;
  storefrontSlug?: string;
}) {
  const id = useId();
  const value = new URLSearchParams(search).get("catalog");

  const items = (
    [
      { value: "packages", label: "Packages" },
      { value: "services", label: "Services" },
      { value: "venues", label: "Venues" },
      { value: "organizers", label: "Organizers" },
    ] as const
  ).map((item) => ({
    ...item,
    id: `${id}-${item.value}-tab`,
    panelId: `${id}-${item.value}-panel`,
  }));

  const kind = items.find((item) => item.value === value)?.value ?? "packages";

  return (
    <div className="customer-content customer-catalog">
      <PageHeader
        title="Catalogs"
        description="Find packages, services, venues, and organizers for your event."
      />
      <Tabs
        role="tablist"
        aria-label="Catalog categories"
        active={kind}
        items={items}
        onChange={(next) =>
          navigateWorkspace(
            storefrontCustomerPath(
              `${customerPaths.Catalogs}?catalog=${next}`,
              storefrontSlug,
            ),
          )
        }
      />
      {items.map((item) => (
        <div
          key={item.value}
          role="tabpanel"
          id={item.panelId}
          aria-labelledby={item.id}
          hidden={item.value !== kind}
          tabIndex={0}
        >
          {item.value === kind &&
            (kind === "venues" || kind === "organizers" ? (
              <CustomerCatalogDiscovery kind={kind} />
            ) : (
              <PublicCatalog
                kind={kind}
                mode="overview"
                showFilters
                publicDetailLayout
                compactCards
              />
            ))}
        </div>
      ))}
    </div>
  );
}
