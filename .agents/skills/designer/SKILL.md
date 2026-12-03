---
name: designer
description: Design, improve, or review SALIKHA screens. Use when the user invokes $designer or asks for UI/UX help with a screen, a flow, shared controls, or a new visual direction. Selects the relevant design skills and reviews implemented UI.
---

# SALIKHA designer

Start with the screen, the person using it, and the task they need to complete. Follow the user's requested mode. A critique, reference search, or plan stays read-only. For implementation, follow the [frontend guide](../../../context-factory/areas/frontend/SKILL.md) and [package reuse workflow](../../../context-factory/areas/packages/references/reuse.md). Inspect the current route and the components behind it. When restoring a design, find the original in this checkout and preserve the behavior the user identified.

Choose the row that answers the request and use its linked guidance. Combine rows when they solve different parts of the same task. If “audit” is ambiguous, use the named screen or diff to infer the target and ask only when the choice between a design critique and a code review is still unclear.

| User intent | Skill and how to use it |
| --- | --- |
| Make an existing screen clearer or easier to scan | [Impeccable](../impeccable/SKILL.md). For a read-only workspace critique, apply its [workspace design guidance](../impeccable/reference/operate.md) to the existing screen. Use its layout and copy playbooks to simplify the screen when edits are requested. |
| See how shipped products solve a similar problem | Use the connected Mobbin plugin. Load its `best-practices` skill first. For references, use `search` and cite the matching screens or flows. For a reference-led redesign of a specific screen, use `redesign-screen`. If Mobbin is unavailable, identify the missing reference evidence and carry on with any independent local work. |
| Improve drag-and-drop, touch, keyboard use, or interaction feedback | [UI/UX Pro Max](../ui-ux-pro-max/SKILL.md). Look up the specific interaction in its UX guidance. For moving items, check dragging, an equivalent click or tap action, keyboard operation, and focus after the move. |
| Organize a dashboard around priorities and next actions | [Dashboard Design](../dashboard-design/SKILL.md). Decide what the organizer needs to notice first and put the relevant action beside it. Use the statuses and data the screen actually has. |
| Make buttons, forms, tabs, and dialogs consistent | Apply shadcn/ui's [composition](../shadcn/rules/composition.md) and [form patterns](../shadcn/rules/forms.md) through SALIKHA's existing shared component APIs and theme. For actual registry or setup work, follow the [project integration guide](../../../context-factory/areas/packages/references/shadcn.md) and [shadcn skill](../shadcn/SKILL.md). |
| Explore a fresh visual direction | [Anthropic frontend-design](../frontend-design/SKILL.md). Develop a coherent direction for the requested surface from the brief, existing brand assets, and the role of that screen. |
| Give an implemented interface its final review | [Vercel web-design-guidelines](../web-design-guidelines/SKILL.md). Pass the relevant UI files, use the bundled checklist, and report actionable findings with file and line. A review-only request ends with findings. |

Finish an implementation with the Vercel review of the affected files and the project's [rendered and interaction checks](../../../context-factory/areas/frontend/references/styling-and-verification.md). Report which user actions were exercised and any that still need verification.

## Organizer Catalog example

For “Designer, fix the organizer Catalog,” the agreed design is the original image-led listing cards and a drag-and-drop editor **inside each listing**. Trace the [package](../../../apps/web/src/components/workspaces/admin/catalog/PackagesPage.tsx) and [service](../../../apps/web/src/components/workspaces/admin/catalog/ServicesPage.tsx) screens to their [card](../../../apps/web/src/components/catalog/CatalogCard.tsx) and [editor](../../../apps/web/src/components/catalog/CatalogEditor.tsx). Check the current organizer route and its data before wiring those components into it. Use Impeccable for the listing hierarchy, UI/UX Pro Max for editing interactions, and Vercel for the final code review. Verify an organizer can identify a listing, open it, move content, save, and reopen it.
