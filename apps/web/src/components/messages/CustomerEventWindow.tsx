import { useRef, useState, type ReactNode } from "react";
import {
  WorkspaceDialog,
  Tabs,
  type WorkspaceDialogHandle,
} from "@event-management/ui";
import type { BookingRequest } from "../../lib/data/booking-requests/requests";
import { Quotations } from "../quotations/Quotations";
import type { ConversationContextView } from "./ConversationContext";
import { CustomerEventDetails } from "./CustomerEventDetails";
import { useConversationPreparation } from "./use-conversation-preparation";
import "../../styles/messages/customer-event-window.css";

const views = [
  { value: "details", label: "Event details" },
  { value: "package", label: "Current package" },
  { value: "quotation", label: "Quotation" },
] as const;

export function CustomerEventWindow({
  booking,
  bookingId,
  initialView,
  quotationId,
  panelId,
  organizerName,
  conversationId,
  renderChat,
  onBookingSaved,
  onClose,
  children,
}: {
  booking: BookingRequest | null;
  bookingId: string;
  initialView: ConversationContextView;
  quotationId?: string;
  panelId: string;
  organizerName?: string | null;
  conversationId: string;
  renderChat?: (open: (id: string) => void) => ReactNode;
  onBookingSaved: (booking: BookingRequest) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const workspace = useRef<WorkspaceDialogHandle>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const [view, setView] = useState(initialView);
  const [quoteLink, setQuoteLink] = useState({ id: quotationId, visit: 0 });
  const [dayId, setDayId] = useState<string>();
  const preparation = useConversationPreparation(
    view === "details" ? conversationId : null,
  );

  const day =
    booking?.eventDays.find((d) => d.id === dayId) ?? booking?.eventDays[0];

  const items = views.map((item) => ({
    ...item,
    id: panelId + "-tab-" + item.value,
    panelId: panelId + "-" + item.value,
  }));

  function show(next: ConversationContextView, id?: string) {
    setView(next);

    // The customer may have selected another version since opening the same message.
    if (next === "quotation")
      setQuoteLink((link) => ({ id, visit: link.visit + 1 }));

    if (next === "package" && id) setDayId(id);

    workspace.current?.showMain();
    window.requestAnimationFrame(() =>
      tabs.current
        ?.querySelector<HTMLElement>('[aria-selected="true"]')
        ?.focus({ preventScroll: true }),
    );
  }

  return (
    <WorkspaceDialog
      ref={workspace}
      title="My event"
      icon="calendar"
      context={[booking?.eventType, organizerName || booking?.organizerName]
        .filter(Boolean)
        .join(" · ")}
      sidebar={renderChat?.((id) => show("quotation", id))}
      sidebarIcon="message"
      sidebarLabel="Chat"
      returnLabel="Details"
      className="customer-event-window"
      initialFocus={tabs}
      onClose={onClose}
      closeLabel="Close event details"
    >
      <div className="event-tabs" id={panelId} ref={tabs} tabIndex={-1}>
        <Tabs
          role="tablist"
          aria-label="Event information"
          items={items}
          active={view}
          onChange={(next) => setView(next as ConversationContextView)}
        />
      </div>
      {items.map((item) => (
        <div
          key={item.id}
          className="event-panel"
          role="tabpanel"
          aria-labelledby={item.id}
          id={item.panelId}
          hidden={view !== item.value}
        >
          {view === item.value &&
            (view === "quotation" ? (
              <>
                <div className="event-scroll" tabIndex={0}>
                  <div className="event-sheet">
                    <Quotations
                      bookingId={bookingId}
                      key={quoteLink.visit}
                      quotationId={quoteLink.id}
                      conversationFooter={footer}
                      admin={false}
                      days={booking?.eventDays}
                      timeZone={booking?.timeZone}
                    />
                  </div>
                </div>
                <div ref={setFooter} />
              </>
            ) : (
              <>
                {children}
                {booking &&
                  (view === "package" && !day ? (
                    <p>No event days are available.</p>
                  ) : (
                    <CustomerEventDetails
                      booking={booking}
                      onSaved={onBookingSaved}
                      preparation={preparation}
                      packageDayId={view === "package" ? day?.id : undefined}
                      onViewPackage={
                        view === "package"
                          ? setDayId
                          : (id) => show("package", id)
                      }
                      onViewQuotation={() => show("quotation")}
                    />
                  ))}
              </>
            ))}
        </div>
      ))}
    </WorkspaceDialog>
  );
}
