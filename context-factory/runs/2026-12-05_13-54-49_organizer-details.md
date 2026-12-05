# Organizer Details

Started: 2026-12-05T13:40:52+08:00
Updated: 2026-12-05T13:54:49+08:00
Status: complete
Scope: Let organizer owners and admins edit public business and contact details, show the saved details on published storefronts, and verify tenant isolation. Make no hosted changes.
Checkout: Local `main`. The tested chief result from `t3/organizer-details` was cherry-picked as `fd951f10`. Existing Super Admin changes remain in the working tree.
Continues: [Organizer workspace picker](2026-12-05_11-07-00_organizer-workspace-picker.md)

## Result

The workspace has an Organizer Details section. It validates the business name, introduction, service area, and preferred contact. Backup contact, inquiry hours, reply time, travel guidance, office visits, and social links are optional. The form uses the existing SALIKHA controls and the label-and-control arrangement from Time2book account settings. The storefront uses the saved introduction on its home page and keeps contact information in the footer. Compatible legacy contact data pre-fills the form for review. Existing storefronts retain their publication status. Storage uses the existing organizer-owned business information record without a new migration.

## Verification

The integration stack served a production-format Astro build, Node API, and isolated PostgreSQL with two synthetic organizers. Forty API tests, 26 web tests, and 22 live assertions passed. Browser checks covered validation, save, reload, mobile navigation to Contact, and distinct profiles. The chief separately verified the built function in a local Supabase Edge Runtime. API and web types, changed-file lint, and design, structure, and guidance checks passed. Full `pnpm check` stops at 14 existing lint errors.

## Resume here

Open the [local editor](http://127.0.0.1:46291/__qa-organizer-signin) or [public storefront](http://127.0.0.1:46292/o/orchid-events-qa) while the integration stack is running. The editor link signs into the synthetic owner through the real local login route. Launch scripts live under `.scratch/organizer-details-head/`. Hosted verification awaits a matching release.
