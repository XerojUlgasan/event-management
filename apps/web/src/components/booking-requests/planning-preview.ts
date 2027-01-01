import { createContext } from "react";
import type { DayEditorService } from "./InquiryServiceRow";

export type PlanningPreview = {
  entity: "package" | "service" | "venue";
  id: string;
  draftService?: DayEditorService;
};

export const PlanningPreviewContext = createContext<
  ((item: PlanningPreview) => void) | undefined
>(undefined);
