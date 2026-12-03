# Organizer test login

Started: 2026-12-03T15:53:21+08:00
Updated: 2026-12-03T15:55:38+08:00
Status: complete
Scope: Seeded organizer sign-in for the SALIKHA preview.
Checkout: Current main worktree at `8e622f91`.
Continues: [SALIKHA navigation preview](2026-12-03_15-08-33_salikha-navigation-preview.md)

The organizer test account could sign in but had zero linked workspaces in a fresh browser. The existing workspace resolver sent it to setup. The preview now links the account’s verified profile ID to the existing Styled by AMAC fixture. The account opens its dashboard through `/login?organizer=open`. Workspace edits stay in the browser where they were made.

The optional build setting `PUBLIC_DEMO_AMAC_OWNER_ID` is specific to the mock fixture. The running preview uses the ignored web environment file for the `salikha-preview` mode. To refresh this preview, run `ASTRO_ADAPTER=node pnpm --filter @event-management/web build --mode salikha-preview` and restart the `salikha-web-preview` user service. A replacement preview database requires updating the setting to the new test profile ID before rebuilding.

Through the tunnel, organizer sign-in reached the Styled by AMAC overview with no saved organizer data. The customer test account reached setup through the same sign-in link and saw the unavailable page when it opened the organizer dashboard directly.

## Resume here

Open the organizer home from the preview sign-in and verify that it resolves to the seeded workspace. Keep preview credentials in the existing test configuration.
