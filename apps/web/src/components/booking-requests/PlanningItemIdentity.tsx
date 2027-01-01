import { useContext, type ReactNode } from "react";
import { Button } from "@event-management/ui";
import {
  PlanningPreviewContext,
  type PlanningPreview,
} from "./planning-preview";

export function PlanningItemIdentity({
  entity,
  id,
  name,
  children,
  draftService,
}: {
  entity: PlanningPreview["entity"];
  id: string | null;
  name: string;
  children: ReactNode;
  draftService?: PlanningPreview["draftService"];
}) {
  const showPreview = useContext(PlanningPreviewContext);

  return showPreview && id ? (
    <Button
      variant="plain"
      className="planning-item-identity"
      aria-label={`Preview ${entity} ${name}`}
      onClick={() =>
        showPreview({ entity, id, ...(draftService ? { draftService } : {}) })
      }
    >
      {children}
    </Button>
  ) : (
    <div className="planning-item-identity">{children}</div>
  );
}
