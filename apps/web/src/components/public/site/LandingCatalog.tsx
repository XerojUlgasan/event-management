import { useEffect, useState } from "react";
import { catalogCollections } from "@event-management/contracts/organizer-catalog";
import { Icon, ListingCard, Tabs } from "@event-management/ui";
import { catalogMediaSrc } from "../../../lib/data/catalog/media";
import type { LandingSection } from "../../../lib/services/catalog/landing-preview";

export function LandingCatalog({
  sections,
  base,
  failed,
}: {
  sections: LandingSection[];
  base?: string;
  failed?: boolean;
}) {
  const [active, setActive] = useState<string>(sections[0].collection);

  const items = sections.map(({ collection }) => ({
    value: collection,
    label: catalogCollections[collection],
    id: collection,
    panelId: `preview-${collection}`,
  }));

  // Category pages link back to the individual collection hash.
  useEffect(() => {
    function restoreCategory() {
      const category = window.location.hash.slice(1);

      if (sections.some(({ collection }) => collection === category)) {
        setActive(category);
        document.getElementById("catalog")?.scrollIntoView();
      }
    }
    restoreCategory();
    window.addEventListener("hashchange", restoreCategory);

    return () => window.removeEventListener("hashchange", restoreCategory);
  }, [sections]);

  return (
    <section
      id="catalog"
      className="salikha-wrap landing-section landing-catalog"
      aria-labelledby="catalog-heading"
    >
      <div className="landing-heading">
        <h2 id="catalog-heading">{base ? "Our catalog" : "Event catalog"}</h2>
        <a className="landing-link" href={`${base ?? "/browse"}/${active}`}>
          All {active} <Icon name="arrowUpRight" size={18} />
        </a>
      </div>
      <Tabs
        role="tablist"
        aria-label="Catalog categories"
        items={items}
        active={active}
        onChange={(value) => {
          setActive(value);
          window.history.replaceState(window.history.state, "", `#${value}`);
        }}
      />
      {sections.map(({ collection, entries }) => (
        <div
          key={collection}
          role="tabpanel"
          id={`preview-${collection}`}
          aria-labelledby={collection}
          hidden={active !== collection}
        >
          {entries.map((entry) => (
            <ListingCard
              key={entry.href}
              title={entry.name}
              image={entry.imageUrl && catalogMediaSrc(entry.imageUrl)}
              description={!base && entry.organizer}
              metadata={
                (entry.price || entry.detail) && (
                  <>
                    {entry.price && <strong>{entry.price}</strong>}
                    {entry.detail && <span>{entry.detail}</span>}
                  </>
                )
              }
              link={{
                href: entry.href,
                cue: <Icon name="arrowUpRight" size={18} />,
              }}
            />
          ))}
          {!entries.length && (
            <p className="salikha-empty">
              {failed
                ? `No ${collection} could be loaded.`
                : `No ${collection} have been published yet.`}
            </p>
          )}
        </div>
      ))}
    </section>
  );
}
