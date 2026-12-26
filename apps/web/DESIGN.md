---
name: SALIKHA
description: Platform palette, layouts, and shared controls for the SALIKHA web app.
colors:
  accent: "#233e31"
  surface-page: "#f6f4f1"
  surface-base: "#ffffff"
  text-primary: "#3b3936"
  text-on-accent: "#ffffff"
  border-default: "#d6d0c9"
typography:
  display:
    fontFamily: "Playfair Display, serif"
    fontSize: "clamp(50px, 6.1vw, 88px)"
    fontWeight: 500
    lineHeight: 1.08
    letterSpacing: "-0.035em"
  body:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  caption:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: "0.02em"
  label:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  control:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  support:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.7
    letterSpacing: "normal"
  heroSupport:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "clamp(15px, 1.3vw, 17px)"
    fontWeight: 400
    lineHeight: 1.8
    letterSpacing: "normal"
  aboutBody:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.8
    letterSpacing: "normal"
  tabletDisplay:
    fontFamily: "Playfair Display, serif"
    fontSize: "clamp(48px, 9vw, 72px)"
    fontWeight: 500
    lineHeight: 1.08
    letterSpacing: "-0.035em"
  mobileDisplay:
    fontFamily: "Playfair Display, serif"
    fontSize: "clamp(44px, 11vw, 64px)"
    fontWeight: 500
    lineHeight: 1.08
    letterSpacing: "-0.035em"
  mobileSection:
    fontFamily: "Playfair Display, serif"
    fontSize: "clamp(32px, 8vw, 42px)"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "-0.03em"
rounded:
  control: "8px"
  button: "9px"
  panel: "10px"
  dialog: "16px"
spacing:
  control: "12px"
  section: "clamp(64px, 7vw, 100px)"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.text-on-accent}"
    rounded: "{rounded.button}"
    padding: "0 18px"
    height: "43px"
  field:
    backgroundColor: "{colors.surface-base}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.control}"
    padding: "11px 12px"
---

# Web design reference

## Choose the layout

| Surface | Current layout and styles |
| --- | --- |
| SALIKHA home and discovery | [Public document](src/layouts/SalikhaDocument.astro) and [public styles](src/styles/public/salikha.css) |
| Organizer storefronts | [Public document](src/layouts/SalikhaDocument.astro), [storefront component](src/components/public/site/OrganizerStorefront.tsx), and [shared public styles](src/styles/public/site.css) |
| SALIKHA organizer and platform workspaces | [Workspace document](src/layouts/SalikhaWorkspaceDocument.astro) and [workspace styles](src/styles/salikha/workspaces.css) |
| SALIKHA public catalog and showcases | [Public document](src/layouts/PublicDocument.astro) and [public styles](src/styles/public/site.css) |
| SALIKHA sign-in and customer workspace | [Workspace document](src/layouts/WorkspaceDocument.astro) and [app styles](src/styles/app.css) |

The frontmatter and Impeccable sidecar show values from the shared palette, public typography, and controls. Check the affected layout and stylesheet for spacing and breakpoints.

## Platform palette

Pine `#233e31` (`--pine-800`, used by `--accent`) is the single brand accent across SALIKHA, including the catalog. Aim for 60% stone surfaces, 30% charcoal text, and 10% pine accents. Success uses the separate green status tokens. Warning, danger, and information also keep their own status colors.

Meet WCAG AA for each text and background pairing. Use `--text-secondary` on `--surface-raised`. Use `--text-muted` only on surfaces where it passes contrast.

## Shared controls and tokens

- Reuse [UI package exports](../../packages/ui/src/index.ts), [shared styles](../../packages/ui/src/styles.css), and [theme tokens](../../packages/theme/src/theme.css). Keep page-specific composition with the route.
- Use semantic color tokens in component CSS. Keep hex definitions in theme primitives, with the fixed `--google-*` colors reserved for Google Sign-In. A scope such as the catalog or schedule can re-point existing semantic tokens to shared values. Follow the [three-layer token rules](../../context-factory/areas/packages/references/theme-and-verification.md#color-token-layers).
- The [shared app stylesheet](src/styles/app.css) loads [local DM Sans and Playfair Display fonts](src/styles/catalog/public-preview.css). Check the affected styles for type sizes and weights.
- Keep the source artwork and proportions in [Brand](../../packages/ui/src/molecules/Brand.tsx) and [Wordmark](../../packages/ui/src/atoms/Wordmark.tsx).
- Follow the [package reuse workflow](../../context-factory/areas/packages/references/reuse.md) and inspect the affected layout, responsive states, and keyboard focus.
