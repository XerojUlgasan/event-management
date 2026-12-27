# Spec: Package services

Ticket: [#213](https://github.com/XerojUlgasan/event-management/issues/213) · Status: plan only, nothing is built yet

## Goal

Let an organizer sell the same service on different terms in each package. A photo booth can cover 30 guests for 2 hours on its own, but 50 guests for 3 hours in a debut package.

```text
Organizer adds a service to a package → sets its guests, hours and extra fees
→ customer sees service cards on the package page
→ booking form, Planning, quote and assistant use the package's terms
```

This builds on #209, #210, #211 and #212 in branch `feat/booking-guests-hours-venue`. Building starts after that work is on `main`. File paths and behavior below were checked on that branch at commit `04b1ed72`.

## Example

Made-up prices. The package costs ₱148,000, includes 50 guests and charges ₱650 per extra guest.

| Service | On its own | In this package | Extra guests | Extra hours |
| --- | --- | --- | --- | --- |
| Photo Booth | ₱4,000 for 30 guests and 2 hours | 50 guests, 3 hours | On, rate empty: the service's own ₱50 | On, ₱1,200 instead of ₱1,500 |
| Catering | ₱25,000 for 50 guests | 50 guests | On, rate empty: the service's own ₱500 | Doesn't charge by hour |
| Souvenirs | ₱3,000 for 50 guests | 50 guests | Off | Doesn't charge by hour |
| Event Host | ₱6,000, fixed | Included | None | None |

A customer brings 65 guests, with 60 guests and 4 hours for the photo booth:

| Line | Amount |
| --- | ---: |
| Package | ₱148,000 |
| 15 extra package guests × ₱650 | ₱9,750 |
| 10 extra photo booth guests × ₱50 | ₱500 |
| 1 extra photo booth hour × ₱1,200 | ₱1,200 |
| **Total** | **₱159,450** |

Catering still covers 50 guests. Adding the other 15 costs 15 × ₱500 = ₱7,500 and makes the total ₱166,950.

## Screens

The layout is approved. These are mockups with made-up data.

| Package editor | Package page | Booking form |
| --- | --- | --- |
| ![Package editor with guests, hours and on/off settings for each service](../docs/screenshots/issue-213/package-editor.png) | ![Package page with service cards that cross out standalone values](../docs/screenshots/issue-213/package-page.png) | ![Booking form with extra guests and hours for each service](../docs/screenshots/issue-213/booking-form.png) |

## Rules

### What the organizer sets

1. A package has one price. An included service has no price of its own inside the package.
2. Each included service has its own **included guests** and **included hours** in the package. They start from the service's own amounts. Later changes to the service don't change them.
3. **Let customers add guests** and **Let customers add hours** can each be turned on or off. Each starts on when the service has a rate for it.
4. Each has an optional rate for this package. An empty rate uses the service's current rate. If neither has a rate, the extra shows "Price on request".
5. The package's extra-guest fee covers the package and its venue only. Service extras are always charged on top.
6. Settings appear only for what the service charges by. A fixed-price service shows only "Included".
7. Services priced only per guest or per hour can be included. The organizer must type the included amount, because the service has none. An empty extra rate uses the service's own per-guest or per-hour price.

### Limits

8. Maximum guests and hours stay on the service. A package can't include more than the maximum, and a customer can't add past it.
9. A service's maximum can't be lowered below what a package includes. The message names the packages.
10. When the day has more guests than a service covers, the form shows a note such as "Catering covers 50 of your 65 guests". The inquiry can still be sent.
11. The server applies the same rules as the form and refuses extras the organizer turned off.

### Venue

12. The venue has no settings of its own in the package. The package page shows it as a card.
13. The package editor warns when the package's guests or hours go over the venue's maximum guests or included hours. The package can still be saved.

### Charges and quotes

14. Extra charge = (requested − included in the package) × rate, never below zero. Part of an extra hour counts as a full hour.
15. Sent quotes keep their quantities and rates when package terms change later.

### Service cards

16. Each card shows the service's photo, name, included guests and hours, and extra rates. An extra that is turned off shows "Not available".
17. A standalone value is crossed out only when the package's value is better: more guests, more hours or a lower rate.
18. The standalone price is crossed out beside "Included" only when the package includes at least the standalone guests and hours. A service without a price shows only "Included".

## Table

One row per service in a package. It holds only the package's terms. The service's name, photos, standalone price and maximums stay in `services`.

```sql
CREATE TABLE public.package_services (
  organizer_id          uuid NOT NULL,
  package_id            uuid NOT NULL,
  service_id            uuid NOT NULL,

  -- What the package price covers
  included_pax          integer,
  included_minutes      integer,

  -- Extra guests. An empty rate uses the service's own rate.
  allow_extra_guests    boolean NOT NULL DEFAULT false,
  extra_pax_rate_minor  bigint,

  -- Extra hours. An empty rate uses the service's own rate.
  allow_extra_hours     boolean NOT NULL DEFAULT false,
  extra_hour_rate_minor bigint,

  sort_order            integer NOT NULL DEFAULT 0,

  PRIMARY KEY (package_id, service_id),

  CONSTRAINT package_services_package_fkey
    FOREIGN KEY (organizer_id, package_id)
    REFERENCES public.packages (organizer_id, id) ON DELETE CASCADE,
  CONSTRAINT package_services_service_fkey
    FOREIGN KEY (organizer_id, service_id)
    REFERENCES public.services (organizer_id, id) ON DELETE RESTRICT,

  CONSTRAINT package_services_included_check
    CHECK (included_pax > 0 AND included_minutes > 0),
  CONSTRAINT package_services_guests_check
    CHECK (extra_pax_rate_minor IS NULL
      OR (allow_extra_guests AND extra_pax_rate_minor >= 0)),
  CONSTRAINT package_services_hours_check
    CHECK (extra_hour_rate_minor IS NULL
      OR (allow_extra_hours AND extra_hour_rate_minor >= 0))
);

-- Finds every package that includes a service
CREATE INDEX package_services_service_idx
  ON public.package_services (organizer_id, service_id);

ALTER TABLE public.package_services ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.package_services FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON public.package_services FROM %I', client_role);
    END IF;
  END LOOP;
END $$;
```

| Protection | Result |
| --- | --- |
| `organizer_id` in both foreign keys | A package can't include another organizer's service |
| Primary key | A service appears once in each package |
| `ON DELETE CASCADE` on the package | Deleting a package removes its rows |
| `ON DELETE RESTRICT` on the service | A service can't be deleted while a package includes it |
| Rate checks | A rate can't stay saved while its setting is off |
| Row level security and revoked access | Browser roles can't read the table. Only the API can |

Rules that need the service's own row, such as the maximum or a required included amount, are checked by the API while the service is locked.

The SQL ran in a throwaway PGlite database with stand-in `packages` and `services` tables. All 19 checks passed. It hasn't run against the full schema yet.

An older `package_services` table, tied to package versions, was [dropped on 2026-11-18](../apps/api/prisma/migrations/20261118121512_remove_package_services/migration.sql). This is a new design, not a restore.

### Moving off `packages.contents`

- Included services leave `packages.contents`. Items, notes and exclusions stay there. A service is never stored in both places.
- Bookings need no new columns. `event_days_services` already saves the requested guests and hours for each service.
- The app isn't live, so there is no backfill. Reset test databases with `pnpm db:reset`, as in the [catalog data decision](SPEC-catalog-data.md).

## What changes in the code

| Area | Change | Main files |
| --- | --- | --- |
| Shared terms | Add one function that combines a service with its package row. Every screen and the server call it before pricing | `packages/contracts/src/catalog-service-terms.ts` |
| Price calculation | Price extras for included per-guest and per-hour services. Today they always cost ₱0 when included | `packages/contracts/src/booking-day-price.ts` |
| Package save and read | Read and write the table for regular and private packages. Remove the "Needs a base price" block | `apps/api/src/services/packages/`, `save-custom-package.ts` |
| Service save, archive and delete | Find packages through the table. Block lowering a maximum below a package's amount | `structured-catalog-references.ts`, `update-service.ts` |
| Package editor | Settings for each service and the venue warning | `PackageEditor.tsx`, `PackageContentsFields.tsx` |
| Package page | Service and venue cards replace the checked list | `CatalogContent.tsx` |
| Booking form | Package amounts, hidden fields for extras that are off, server refusal | `booking-wizard-day.ts`, `BookingWizardChoices.tsx`, `resolve-customer-day.ts` |
| Planning and booking details | Package amounts for each service | `inquiry-day-actions.ts`, `list-booking-event-days.ts`, `InquiryServiceRow.tsx` |
| Quote | Package amounts and rates on new quotes | `daily-quotation.ts` |
| Assistant and search | Read the package's terms. Refresh a package's saved search text when its terms change | `load-knowledge-sources.ts`, `prepare-catalog-knowledge.ts`, `get-public-catalog-item.ts`, `catalog-recommendations.ts` |
| Confirmed private packages | `event_day_decision_scope` reads `contents` to detect changes. It must include the table's rows, or a changed service term goes unnoticed | New migration |
| Demo data | Seed table rows, including one per-guest or per-hour service | `rollout-catalog.ts` |

Not affected: services booked outside a package, venue pricing, payments and permissions.

## Build order

1. Table, generated types and demo data.
2. Shared terms function and price calculation.
3. Package and service saving rules, and the private package change check.
4. Package editor.
5. Package page cards.
6. Booking form and server checks.
7. Planning, booking details and quote.
8. Assistant and search.
9. Full flow in the browser: package editor → package page → booking form → Planning → quote.

## How it will be checked

- The example above totals ₱159,450 on the form and on the first quote.
- One service keeps different terms in two packages after both are reopened.
- Changing the photo booth's own 30 guests to 20 leaves the package at 50.
- With an empty package rate, changing the service's rate from ₱50 to ₱60 changes new estimates. A rate set in the package doesn't change.
- With extras off, the field is hidden and a direct request to the server is refused.
- A ₱300-per-guest service with 50 guests included charges ₱3,000 for 10 more.
- Including more than the maximum is refused, and so is lowering the maximum below a package's amount.
- A package that goes over its venue's limits shows a warning and still saves.
- Changing a service's terms in a confirmed private package is detected.
- A sent quote doesn't change after package terms change.
- Planning and the assistant show the package's terms, not the standalone ones.
- Private packages support the same settings.

## To confirm before building

These follow from decisions already made, but haven't been confirmed.

| Question | Proposal |
| --- | --- |
| Can a service switch to per-guest or per-hour pricing while a package includes it? | Keep blocking it, as today. The package might have no included amount for the new pricing |
| What does the card cross out for a service priced only per guest or per hour? | Its own rate, such as "₱300 per guest", beside "Included" |
| Does a per-guest service's minimum guests apply inside a package? | No. It applies only when the service is booked on its own |

## Not included

- A price for each service inside a package, or a package price calculated from its services.
- Venue terms for each package.
- Letting customers remove or swap included services.
