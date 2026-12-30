import { useMemo, useState, type ReactNode } from "react";
import {
  Button,
  Icon,
  ListingCard,
  SearchField,
  Toast,
} from "@event-management/ui";
import { catalogMediaSrc } from "../../../lib/data/catalog/media";
import type {
  LandingSection,
  organizerHighlights,
} from "../../../lib/services/catalog/landing-preview";
import { BookingSteps } from "./BookingSteps";
import { LandingCatalog } from "./LandingCatalog";

type LandingProps = {
  sections: LandingSection[];
} & (
  | {
      base?: undefined;
      organizers: ReturnType<typeof organizerHighlights> | null;
      failed: boolean;
    }
  | {
      base: string;
      name: string;
      tagline?: string;
      location?: string;
      inquiry: ReactNode;
    }
);

function Spotlight({ landing }: { landing: LandingProps }) {
  const [query, setQuery] = useState("");
  const shop = landing.base !== undefined;
  const search = query.trim().toLocaleLowerCase();

  const tiles = shop
    ? landing.sections
        .find((section) => section.collection === "showcases")
        ?.entries.map((entry) => ({ ...entry, location: entry.detail }))
    : landing.organizers
        ?.filter((item) =>
          `${item.name} ${item.location} ${item.description}`
            .toLocaleLowerCase()
            .includes(search),
        )
        .slice(0, 3);

  if (shop && !tiles?.length) return null;

  return (
    <section
      id={shop ? "showcases" : "organizers"}
      className="salikha-wrap landing-section"
      aria-labelledby="spotlight-heading"
    >
      <div className="landing-heading">
        <h2 id="spotlight-heading">
          {shop ? "Our work" : "Meet the organizers"}
        </h2>
        {!shop && !!landing.organizers?.length && (
          <SearchField
            type="search"
            ariaLabel="Search organizers"
            placeholder="Name or location"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        <a
          className="landing-link"
          href={shop ? landing.base + "/showcases" : "/organizers"}
        >
          {shop ? "All showcases" : "All organizers"}{" "}
          <Icon name="arrowUpRight" size={18} />
        </a>
      </div>
      {tiles?.length ? (
        <div className="landing-tiles" aria-live="polite">
          {tiles.map(({ href, name, location, imageUrl }) => (
            <ListingCard
              key={href}
              title={name}
              metadata={location}
              image={imageUrl && catalogMediaSrc(imageUrl)}
              link={{ href, cue: <Icon name="arrowUpRight" size={18} /> }}
            />
          ))}
        </div>
      ) : (
        <div role="status" className="salikha-empty">
          {!tiles
            ? "Organizers couldn’t be loaded."
            : search
              ? "No organizers match your search."
              : "There are no published organizers to show yet."}
          {search && (
            <Button
              variant="secondary"
              onClick={() => {
                setQuery("");
                document
                  .querySelector<HTMLInputElement>("#organizers input")
                  ?.focus();
              }}
            >
              Clear search
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function HeroPanel({
  image,
  title,
  copy,
  children,
}: {
  image?: string | null;
  title: string;
  copy: string;
  children: ReactNode;
}) {
  return (
    <div className="landing-panel">
      {image && (
        <img
          src={catalogMediaSrc(image)}
          data-catalog-thumbnail-image
          width="960"
          height="640"
          alt=""
          fetchPriority="high"
        />
      )}
      <h2>{title}</h2>
      <p>{copy}</p>
      {children}
    </div>
  );
}

export function PublicLanding(props: LandingProps) {
  const shop = props.base !== undefined;

  const sections = useMemo(
    () =>
      shop
        ? props.sections.filter(
            (section) =>
              section.collection !== "showcases" && section.entries.length,
          )
        : props.sections,
    [props.sections, shop],
  );

  const packages = props.sections.find(
    (section) => section.collection === "packages",
  )?.entries;

  const work = props.sections.find(
    (section) => section.collection === "showcases",
  )?.entries;

  const venues = sections.find(
    (section) => section.collection === "venues",
  )?.entries;

  const first = sections[0]?.collection;
  const context =
    shop && [props.tagline, props.location].filter(Boolean).join(" · ");

  return (
    <div className="public-landing">
      <h1 className="sr-only">
        {shop
          ? props.name
          : "Plan your event or run an event business with Salikha"}
      </h1>
      {context && <p className="landing-context">{context}</p>}
      <div className="landing-hero">
        {shop ? (
          <>
            <HeroPanel
              image={
                venues?.[0]?.imageUrl ??
                work?.[1]?.imageUrl ??
                sections[0]?.entries[0]?.imageUrl
              }
              title={first ? `Explore our ${first}` : "Get to know us"}
              copy={
                first === "packages"
                  ? "See what’s included, how much it costs and how many guests it covers."
                  : first
                    ? "Explore the details and find the right fit for your event."
                    : "Learn more about our work and how we plan events."
              }
            >
              <a
                href={
                  first
                    ? `#${first}`
                    : work?.length
                      ? "#showcases"
                      : "#how-it-works"
                }
                className="landing-cta"
              >
                {first
                  ? `View ${first}`
                  : work?.length
                    ? "Our work"
                    : "How it works"}{" "}
                <Icon name="arrowUpRight" size={18} />
              </a>
            </HeroPanel>
            <HeroPanel
              image={
                venues?.[1]?.imageUrl ??
                work?.[0]?.imageUrl ??
                sections[0]?.entries[1]?.imageUrl
              }
              title="Make it your own"
              copy="Share your date, guest count and ideas with our team."
            >
              <div id="custom-event">{props.inquiry}</div>
            </HeroPanel>
          </>
        ) : (
          <>
            <HeroPanel
              image="/images/wedding.jpg"
              title="Plan your event"
              copy="Meet local organizers, compare packages and ask for a quote."
            >
              <a
                className="landing-cta"
                href="#organizers"
                onClick={() =>
                  document
                    .querySelector<HTMLInputElement>("#organizers input")
                    ?.focus({ preventScroll: true })
                }
              >
                Find an organizer <Icon name="arrowUpRight" size={18} />
              </a>
            </HeroPanel>
            <HeroPanel
              image="/images/catalog-ballroom.jpg"
              title="Run an event business"
              copy="Show your work, send quotes and manage bookings with Salikha."
            >
              <a className="landing-cta" href="/for-organizers">
                See business tools <Icon name="arrowUpRight" size={18} />
              </a>
            </HeroPanel>
          </>
        )}
      </div>
      {!shop && props.failed && (
        <Toast
          tone="danger"
          placement="inline"
          className="salikha-discovery-notice"
        >
          <span>
            {sections.some(({ entries }) => entries.length)
              ? "Some listings couldn’t be loaded."
              : "Listings couldn’t be loaded."}
          </span>
          <a href="/">Try again</a>
        </Toast>
      )}
      <Spotlight landing={props} />
      {!!sections.length && (
        <LandingCatalog
          sections={sections}
          base={props.base}
          failed={!shop && props.failed}
        />
      )}
      <BookingSteps
        storefront={shop}
        sample={packages?.find((entry) => entry.price && entry.guests)}
      />
    </div>
  );
}
