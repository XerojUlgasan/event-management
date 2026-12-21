---
name: clemora-implement
description: Implement, debug, or refactor Clemora code or configuration with coherent contracts, scoped changes, and verifiable outcomes.
---

# Implement

Complete the [mandatory impact analysis](../../README.md#mandatory-impact-analysis) before planning or editing. Recheck the map when evidence changes and reconcile every row with the final diff and results.

## Change and verify

1. Turn the full requested outcome into observable acceptance criteria. Capture a useful baseline and identify constraints, consumers, risky unknowns, and the proof each requires.
2. Sequence coherent units with a before/change/after check. Keep inseparable contracts and callers together; temporary local breakage must be reversible and closed before delivery. Isolate independent writers.
3. Make the smallest sufficient change at the established owner. Verify each unit before dependent work; an inconclusive result is not a pass. Inspect real output and revise the approach when evidence contradicts it.
4. Audit the integrated artifact against every acceptance criterion, affected current docs, the final diff, and selected area requirements. Report actual checks and gaps. For multi-session work, leave a handoff with the checkout, verified results, remaining work, and authorization limits.

## Additional reading

| Change | Required reference |
| --- | --- |
| Shared contract, schema/state, permissions, or indirect consumers | [Contracts](../../areas/contracts/SKILL.md) |
| Any UI change | [Frontend](../../areas/frontend/SKILL.md), [packages](../../areas/packages/SKILL.md), [reuse workflow](../../areas/packages/references/reuse.md) |

Use existing tests that could expose the mistake; add behavior tests when justified. Reversible prose/style changes do not automatically need new tests.
