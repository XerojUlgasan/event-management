# Quotations from Planning

This draft updates the pricing rules in [ticket #144](https://github.com/XerojUlgasan/event-management/issues/144). It covers Organizer Catalog → Venues and Event details → Planning, Quotes, and Booking, for bookings with or without a package.

## Business rules

- **Package.** Charge its fixed base once across all covered days.
- **Venue.** Charge the fixed catalog rate once per day for each separately billed venue. Two days at the same venue produce two lines.
- **Services.** Save whole hours per day in Planning. Sum a standalone service’s hours across days and charge one line. Fixed pricing is `base + max(0, total hours − included hours) × excess rate`. Hourly pricing is `total hours × rate`. The package covers all planned hours for included services, at zero additional charge. Flag missing required hours or prices and block sending.
- **Adjustments.** Fees add and discounts deduct. Each line applies once to the listed days or the whole booking. A fee charged per day uses one line per day.
- **Versions.** The first draft uses current catalog rates. Refresh calculated charges after Planning changes. Sending preserves the breakdown, rates, hours, day coverage, adjustments, and total. A revision carries forward existing rates and uses current rates for newly added items. Confirmation checks the agreed scope and pins the sent version’s prices.
- **Quote display.** Use short day labels and collapsible day sections with the day’s direct charges visible in the header. Only list prices included in each daily subtotal. Group packages, shared services and booking or multi-day adjustments under **One-time charges**. Identify partial day coverage there and keep the agreed schedule in sent day details. Show only total service hours on organizer charge lines.

## Database and contracts

- Add a fixed catalog price to `venues`. Reuse the original catalog links from `booking_requests`, `event_days`, and `event_services`. Daily assignments supply the dates, venue, service IDs, and hours.
- Reuse `quotations.items` JSONB for charges and adjustments. Each line has `type`, `catalogItemId` (null for manual adjustments), `description`, `eventDayIds`, `direction` (`add` or `deduct`), and `amountMinor`, plus applicable pricing terms. Validate that day IDs belong to the booking. An empty array means whole booking for adjustments. Apply the direction to each amount in centavos and count the package line once.
- Keep daily scope in `quotations.event_scope` and the total in `total_amount_minor`. Use existing quote versions for price snapshots. Align API and database validation, preserve older sent amounts and legacy `eventDayId` reads, and reconcile legacy add-on offers so each service is charged once.

## Acceptance

- A ₱15,000 package, one ₱7,000 venue day, an ₱8,000 service, a ₱500 day fee, and a ₱1,000 booking discount total **₱29,500**. A second identical venue day brings it to **₱36,500**.
- A package-included service that exceeds its included hours stays in the event schedule and adds ₱0 to the quote.
- After a catalog price change, adding a service preserves prior rates. Customers can reopen their own earlier versions with the original amounts. Apply existing organizer permissions and deny cross-workspace changes.
