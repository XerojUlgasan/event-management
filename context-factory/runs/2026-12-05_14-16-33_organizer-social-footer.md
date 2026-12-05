# Organizer social links and storefront footer

Started: 2026-12-05T14:16:33+08:00
Updated: 2026-12-05T14:31:20+08:00
Status: complete
Scope: Redesign social link editing and the public organizer storefront footer. Verify both on an isolated local stack.
Checkout: Local `main` integrated the reviewed feature as `fcd26605` from `t3/organizer-social-footer-redesign`. Existing Super Admin changes were preserved.
Continues: [Organizer Details](2026-12-05_13-54-49_organizer-details.md)

## Result

The Organizer Details editor uses the shared controls and icons for Facebook, LinkedIn, Instagram, and YouTube. Each can be selected once and requires a URL on that platform. Website and custom links keep their editable labels and URLs. The optional platform identifier is stored in the existing organizer profile JSON.

The `/o/:slug` footer groups featured profiles under **Connect with us**. It gives the business name, contact links, coverage, and office visits distinct sections. The layout stacks at narrow widths and omits empty sections. Mobile navigation opens and focuses **Contact**. The organizer directory and inquiry actions are still reachable.

## Verification

The isolated chief checkout passed browser and live API checks against disposable PostgreSQL with Node and the local Supabase Edge Runtime. Those checks covered save and reload, invalid and duplicate links, removal, legacy values, stale versions, and organizer isolation.

On `main`, the production-format Astro build, web/API/UI types, changed-file lint and formatting, design, structure, and guidance checks passed. Ten contract and routing tests, six organizer API tests, and seven storefront inquiry tests passed. The running Node API and Astro build showed invalid URL focus, all four persisted profiles, a preserved custom link, and removal that survived reload. The footer fit at 320, 375, and 1440 px. The second organizer showed none of Orchid’s links. No database migration was needed. Full `pnpm check` stopped at 14 existing lint errors in untouched files. Hosted verification awaits a matching release.

## Resume here

While the local QA stack is running, use the [synthetic organizer sign-in](http://127.0.0.1:46291/__qa-organizer-signin) and [Orchid storefront](http://127.0.0.1:46292/o/orchid-events-qa#organizer-contact). The Astro build is under `.scratch/organizer-social-footer-head/web-dist`. Use the local Node API launcher from the previous Organizer Details run.
