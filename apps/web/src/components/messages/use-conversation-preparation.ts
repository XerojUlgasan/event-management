import { useEffect, useState } from "react";
import type { CustomerEventPreparation } from "@event-management/contracts/event-preparation";
import { getMyConversationPreparation } from "../../lib/data/messages/conversations";

export type ConversationPreparationState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "loaded"; data: CustomerEventPreparation | null };

export function useConversationPreparation(conversationId: string | null) {
  const [state, setState] = useState<ConversationPreparationState>({
    status: "loading",
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!conversationId) return;

    let active = true;
    void getMyConversationPreparation(conversationId).then(
      (data) => {
        if (active) setState({ status: "loaded", data });
      },
      () => {
        if (active) setState({ status: "failed" });
      },
    );

    return () => {
      active = false;
    };
  }, [conversationId, attempt]);

  return {
    state,
    onRetry: () => {
      setState({ status: "loading" });
      setAttempt((value) => value + 1);
    },
  };
}
