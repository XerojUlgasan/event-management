import { useEffect, useState } from "react";
import { Button, Dialog, Icon } from "@event-management/ui";
import type { OrganizerCatalog } from "@event-management/contracts/organizer-catalog";
import type { ChatConversation } from "../../lib/data/messages/conversations";
import { getStorefrontCatalog } from "../../lib/data/salikha/storefront";
import { ConversationBooking } from "./ConversationBooking";
import { StorefrontInquiry } from "./StorefrontInquiry";

export function ConversationInquiryAction({
  conversation,
  onClick,
}: {
  conversation: ChatConversation;
  onClick: () => void;
}) {
  if (
    conversation.kind === "salikha" ||
    conversation.kind === "storefront_direct" ||
    (conversation.organizerId &&
      conversation.organizerSlug &&
      (!conversation.customerId || conversation.isOrganizerAssistant))
  )
    return null;

  return (
    <Button
      variant="secondary"
      className="message-booking-action"
      aria-label="Create booking request"
      title="Create booking request"
      aria-haspopup="dialog"
      onClick={onClick}
    >
      <Icon name="plus" size={20} />
      <span>Create booking request</span>
    </Button>
  );
}

export function ConversationEventInquiry({
  conversationId,
  organizerId,
  organizerSlug,
  onClose,
  onSubmitted,
}: {
  conversationId: string;
  organizerId: string | null;
  organizerSlug: string | null;
  onClose: () => void;
  onSubmitted: (conversationId: string) => void;
}) {
  if (!organizerId || !organizerSlug)
    return (
      <ConversationBooking
        conversationId={conversationId}
        onClose={onClose}
        onSubmitted={() => onSubmitted(conversationId)}
      />
    );

  return (
    <OrganizerEventInquiry
      conversationId={conversationId}
      organizerId={organizerId}
      organizerSlug={organizerSlug}
      onClose={onClose}
      onSubmitted={onSubmitted}
    />
  );
}

function OrganizerEventInquiry({
  conversationId,
  organizerId,
  organizerSlug,
  onClose,
  onSubmitted,
}: {
  conversationId: string;
  organizerId: string;
  organizerSlug: string;
  onClose: () => void;
  onSubmitted: (conversationId: string) => void;
}) {
  const [catalog, setCatalog] = useState<OrganizerCatalog | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;

    void getStorefrontCatalog(organizerSlug)
      .then((result) => {
        if (!active) return;

        if (result.organizer.id === organizerId) setCatalog(result);
        else setFailed(true);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
    };
  }, [attempt, organizerId, organizerSlug]);

  if (catalog)
    return (
      <StorefrontInquiry
        organizer={catalog.organizer}
        items={catalog.items}
        autoOpen
        conversation={{ id: conversationId, onClose, onSubmitted }}
      />
    );

  return (
    <Dialog
      title="Event inquiry"
      onClose={onClose}
      actions={
        failed && (
          <Button
            onClick={() => {
              setFailed(false);
              setAttempt((value) => value + 1);
            }}
          >
            Try again
          </Button>
        )
      }
    >
      <p role="status">
        {failed
          ? "The organizer’s catalog is unavailable."
          : "Loading the organizer’s catalog…"}
      </p>
    </Dialog>
  );
}
