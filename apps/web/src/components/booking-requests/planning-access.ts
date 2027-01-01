import type { InquiryWorkflow } from "@event-management/contracts/inquiry-workflow";

export function canPlanDays(
  state: Pick<InquiryWorkflow, "canManageDays" | "terminalState">,
) {
  return (
    state.canManageDays &&
    (!state.terminalState || state.terminalState === "confirmed")
  );
}
