---
name: Styled by AMAC
description: Styled by AMAC layout and shared control tokens for the web app.
colors:
  charcoal: "#3a3937"
  paper: "#f4f4f4"
  taupe: "#a89c95"
  taupe-text: "#71645a"
  surface: "#ffffff"
  border: "#d7d1cd"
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
    backgroundColor: "{colors.charcoal}"
    textColor: "{colors.surface}"
    rounded: "{rounded.button}"
    padding: "0 18px"
    height: "43px"
  field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.charcoal}"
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
| Styled by AMAC public pages | [Public document](src/layouts/PublicDocument.astro) and [public styles](src/styles/public/site.css) |
| Styled by AMAC sign-in and workspace shell | [Workspace document](src/layouts/WorkspaceDocument.astro) and [app styles](src/styles/app.css) |

The frontmatter and Impeccable sidecar describe the Styled by AMAC palette, shared public typography, and shared controls. Check the affected layout and stylesheet for surface-specific colors, spacing, and breakpoints.

## Shared controls and tokens

- Reuse [UI package exports](../../packages/ui/src/index.ts), [shared styles](../../packages/ui/src/styles.css), and [theme tokens](../../packages/theme/src/theme.css). Keep page-specific composition with the route.
- Use semantic surface, text, border, and status tokens. Preserve the existing `--cl-*` and wine/cream aliases for their consumers. Use readable taupe for text and focus indicators on Styled by AMAC surfaces. Keep decorative taupe for accents and retain distinct success, warning, danger, and information states.
- The [shared app stylesheet](src/styles/app.css) loads [local DM Sans and Playfair Display fonts](src/styles/catalog/public-preview.css). Check the affected styles for type sizes and weights.
- Keep the source artwork and proportions in [Brand](../../packages/ui/src/molecules/Brand.tsx) and [Wordmark](../../packages/ui/src/atoms/Wordmark.tsx).
- Follow the [package reuse workflow](../../context-factory/areas/packages/references/reuse.md) and inspect the affected layout, responsive states, and keyboard focus.
