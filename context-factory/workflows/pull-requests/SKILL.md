---
name: pull-requests
description: Prepare, stack, publish, or land authorized SALIKHA pull requests.
---

# Pull requests

Follow [mandatory impact analysis](../../README.md#mandatory-impact-analysis). Confirm which Git and publication actions the user authorized. Implementation authority alone does not grant permission to branch, commit, publish, merge, or deploy.

1. Confirm the repository, checkout, working changes, and intended base from Git and remote state. Use the task branch or the `codex/` prefix for new agent branches unless directed otherwise.
2. Review the complete intended diff, including relevant untracked files, generated contracts, tests, and docs. Keep inseparable changes together or document a compatible rollout.
3. Set stack bases explicitly. Put dependent changes on their parent branches and independent work on the shared base. Serialize shared Git writes.
4. Before pushing, follow the [review workflow](../review/SKILL.md) and run the mapped checks. Summarize the change in the title. In the body, explain the outcome, verification, and any risks, dependencies, or rollout steps.
5. Before publishing, verify the target, base, and head. Read back the resulting PR. For an authorized merge, recheck the exact PR, head, base, checks, and merge scope. Land parents before children and recheck child diffs after synchronization.
