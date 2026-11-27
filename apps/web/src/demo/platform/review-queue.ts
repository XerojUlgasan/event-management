import type { DemoApplication } from "../../lib/services/platform/demo-onboarding";

export const sampleReviewCases = [
  {
    id: "sample-fieldwork",
    name: "Fieldwork Events",
    plan: "studio",
    status: "pending",
  },
  {
    id: "sample-common-room",
    name: "Common Room Studio",
    plan: "team",
    status: "review",
  },
] satisfies (DemoApplication & { name: string })[];
