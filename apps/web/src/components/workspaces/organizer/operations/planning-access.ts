import type { InquiryWorkflow } from "@event-management/contracts/inquiry-workflow";

export function canPlanDays(state: InquiryWorkflow) {
  return (
    state.canManageDays &&
    (!state.terminalState || state.terminalState === "confirmed")
  );
}
