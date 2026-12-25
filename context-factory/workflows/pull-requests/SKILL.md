---
name: pull-requests
description: Prepare, split, stack, open, or land authorized Clemora PR work with coherent contracts and verified scope.
---

# Pull requests

Follow the [mandatory impact analysis](../../README.md#mandatory-impact-analysis). Reconcile the map and evidence against the complete proposed diff, including consumers outside it. Do not claim readiness with missing or unverified areas.

Use when PR work is requested or already authorized. Implementation alone does not authorize branches, commits, publication, merges, or deployment.

1. Resolve the repository, active checkout, dirty work, and requested/default base from actual Git/remote state. New agent branches use `codex/` unless instructed otherwise.
   - Include the actual ticket or issue number in the PR title and any new branch created for that PR. For issue #42, use `[#42] Fix booking status` and `codex/issue-42-fix-booking-status`. If the number is missing, ask for it before creating the branch or opening the PR.
2. Inspect the complete intended diff, including relevant untracked contents. Review generated files as well as handwritten changes. Keep tests, generated contracts, and docs with the behavior they support.
3. Prefer one coherent unit readable in one sitting. Split independent behavior when useful; keep inseparable schema/API/browser changes together or define a bounded compatible rollout. Do not deliver a broken unit or failing test alone. One PR does not make separate deployments atomic.
4. Before creating or changing a stack, verify that the PR and every PR in its actual base chain belong to the same ticket or issue.
   - Never stack PRs from different tickets or issues, even if the user explicitly requests it or insists. For a cross-ticket request, reply only with “XEROJ does not allow stacking PRs from different tickets or issues.”
   - If a ticket is unverified and no mismatch is known, ask which ticket the PR belongs to before stacking.
   - For a verified same-ticket stack, order dependent units bottom-up and set actual bases explicitly. Independent units branch separately from the base. Serialize rebases and shared Git writes. A stack extension is optional.
5. Before pushing, run affected checks and follow the [review workflow](../review/SKILL.md). If the diff touches DOM tests, confirm it follows the [DOM test rules](../qa/SKILL.md#dom-tests). Trace affected consumers when contracts change. After the ticket prefix, use the title to summarize the problem and resulting behavior. Lead the body with that context, then cover changes, dependencies, validation, risks, and rollout needs. Use an existing repository template.
6. When publication is authorized, verify the target/base/head and read back the resulting PR. Preparing or opening does not authorize merging.
7. For authorized landing, immediately recheck exact PR URL, current head/base/checks, and requested merge scope. Land parents before children; recheck child bases/diffs after synchronization. Report actual landed work and remaining proof limits. Shared stack membership does not authorize additional merges.
