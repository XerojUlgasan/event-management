import { BookingRequestDialog } from "./BookingRequestDialog";

export function ConversationBooking({
  conversationId,
  onClose,
  onSubmitted,
}: {
  conversationId: string;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  return (
    <BookingRequestDialog
      item={null}
      conversationId={conversationId}
      resume
      onClose={onClose}
      onSubmitted={onSubmitted}
    />
  );
}
