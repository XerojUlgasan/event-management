import { Icon } from "@event-management/ui";
import { getDefaultOrganizerBrand } from "../../../lib/services/organizers/branding";

const organizers = [
  {
    slug: "amac",
    image: "/images/dinner.jpg",
    imageAlt: "A dinner table prepared for an event",
  },
  {
    slug: "luna",
    image: "/images/catalog-greenery.jpg",
    imageAlt: "Greenery arranged for a celebration",
  },
];

export function OrganizerDirectoryCards({
  heading: Heading,
  eager = false,
}: {
  heading: "h2" | "h3";
  eager?: boolean;
}) {
  return (
    <div className="marketing-organizers">
      {organizers.map(({ slug, image, imageAlt }) => {
        const { name } = getDefaultOrganizerBrand(slug);
        const titleId = `organizer-card-${slug}`;

        return (
          <a
            key={slug}
            className="marketing-organizer"
            href={`/${slug}`}
            data-organizer-brand={slug}
            aria-labelledby={titleId}
          >
            <div className="marketing-organizer-image">
              <img
                src={image}
                alt={imageAlt}
                loading={eager ? undefined : "lazy"}
              />
            </div>
            <div className="marketing-organizer-title">
              <Heading id={titleId} data-organizer-name>
                {name}
              </Heading>
              <span data-organizer-logo hidden />
              <Icon name="arrow" size={18} />
            </div>
          </a>
        );
      })}
    </div>
  );
}
