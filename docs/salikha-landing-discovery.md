# SALIKHA landing discovery

**Visitor task.** Find an organizer or offering, compare a few options, and open the organizer’s storefront or listing details.

## Landing sections

| Section | Maximum cards | Browse action | Card destination |
| --- | ---: | --- | --- |
| Packages | 3 | All packages | The organizer’s package detail |
| Services | 3 | All services | The organizer’s service detail |
| Venues | 3 | All venues | The organizer’s venue detail |
| Showcases | 3 | All showcases | The organizer’s showcase detail |
| Meet the organizers | 3 | Organizer directory | The organizer’s storefront |

- Keep the hero, the organizer-business call to action, and the existing SALIKHA visual identity. Put section links below the hero so visitors can jump to a category.
- Use published storefronts and their public listings. Keep the directory’s name order. For offerings, show one listing from each organizer in directory order before showing a second from the same organizer.
- Keep category browsing at `/browse/packages`, `/browse/services`, `/browse/venues`, and `/browse/showcases`. Each page shows up to 12 listings and uses links for pagination. The organizer directory searches names, locations, and descriptions and pages its results when needed.

## Listing card layout

- Use the shared [`ListingCard`](../packages/ui/src/molecules/ListingCard.tsx) at every width. At 620 CSS pixels and below, use a compact row with a square thumbnail to the left of the title and metadata. Above 620 pixels, keep large images above the title and show action cues where supplied.
- Reuse this card for package, service, venue, and showcase previews throughout public organizer storefronts. The storefront homepage section heading supplies the listing type. Public listing and organizer cards omit descriptions at every width. Full descriptions are available in the linked detail or storefront.
- On phone-width listing rows, show the organizer, price, capacity, and location where supplied. A public card has one keyboard stop and a visible focus ring. Section links and pagination touch targets are at least 44 CSS pixels tall on phones.
- Display up to three cards per row on desktop and a single column at 620 CSS pixels and below. Use a shallow crop for the hero photo on phones.

## Data states and acceptance

- A section with no published records shows a category-specific empty message. If a catalog request fails, show a retry link and retain results from organizers whose requests succeeded.
- Verify the card cap with more than three records. Open each of the four category pages and the organizer directory. Check pagination, organizer search, and tenant-correct card destinations.
- At widths of 320, 390, and 1440 CSS pixels, verify readable text, keyboard focus, and a page without horizontal overflow. Category and card links work before browser scripts load.
