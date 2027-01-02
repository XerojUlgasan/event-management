import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  WorkspaceDialog,
  Tabs,
  type WorkspaceDialogHandle,
} from "@event-management/ui";
import type { BookingRequest } from "../../lib/data/booking-requests/requests";
import { Quotations } from "../quotations/Quotations";
import type { ConversationContextView } from "./ConversationContext";
import { CustomerEventDetails } from "./CustomerEventDetails";
import { CustomerPlanningPreview } from "./CustomerPlanningPreview";
import { isPastPlanningDay } from "../booking-requests/InquiryDayRail";
import {
  PlanningPreviewContext,
  type PlanningPreview,
} from "../booking-requests/planning-preview";
import { useConversationPreparation } from "./use-conversation-preparation";
import "../../styles/messages/customer-event-window.css";

type CustomerView = "details" | "quotation";

const views = [
  { value: "details", label: "Event details" },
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
  onPaymentConfirmed,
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
  onPaymentConfirmed?: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const workspace = useRef<WorkspaceDialogHandle>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const [view, setView] = useState<CustomerView>(
    initialView === "package" ? "details" : initialView,
  );
  const [preview, setPreview] = useState<PlanningPreview>();
  const chat = useRef<HTMLDivElement>(null);
  const previewTrigger = useRef<HTMLElement | null>(null);
  const [quoteLink, setQuoteLink] = useState({ id: quotationId, visit: 0 });
  const [dayId, setDayId] = useState<string>();
  const [planningBusy, setPlanningBusy] = useState(false);
  const [planningEditing, setPlanningEditing] = useState(false);
  const planningLocked = planningBusy || planningEditing;

  const handleEditingChange = useCallback((editing: boolean) => {
    setPlanningEditing(editing);

    if (!editing) setPreview(undefined);
  }, []);

  const preparation = useConversationPreparation(
    view === "details" ? conversationId : null,
  );

  const day =
    booking?.eventDays.find((d) => d.id === dayId) ??
    booking?.eventDays.find((d) => !isPastPlanningDay(d)) ??
    booking?.eventDays[0];

  function showChat() {
    setPreview(undefined);
    window.requestAnimationFrame(() =>
      chat.current
        ?.querySelector<HTMLElement>("textarea, button")
        ?.focus({ preventScroll: true }),
    );
  }

  function showPreview(item: PlanningPreview) {
    previewTrigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setPreview(item);
    workspace.current?.showSidebar();
  }

  const showDetails = useCallback(() => {
    setPreview(undefined);
    workspace.current?.showMain();
    window.requestAnimationFrame(() => {
      const target = previewTrigger.current;

      if (target?.isConnected) target.focus({ preventScroll: true });
      else tabs.current?.focus({ preventScroll: true });
    });
  }, []);

  useEffect(() => {
    if (!preview) return;

    const dialog = tabs.current?.closest("dialog");

    if (!dialog) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        (event.target instanceof Element &&
          event.target.closest("dialog") !== dialog) ||
        !window.matchMedia("(max-width: 679px)").matches ||
        event.isComposing
      )
        return;

      event.preventDefault();
      event.stopPropagation();
      showDetails();
    };

    dialog.addEventListener("keydown", onKeyDown, true);

    return () => dialog.removeEventListener("keydown", onKeyDown, true);
  }, [preview, showDetails]);

  const items = views.map((item) => ({
    ...item,
    id: panelId + "-tab-" + item.value,
    panelId: panelId + "-" + item.value,
    disabled: planningLocked,
  }));

  function show(next: CustomerView, id?: string) {
    if (planningLocked) return;

    setView(next);
    setPreview(undefined);

    // The customer may have selected another version since opening the same message.
    if (next === "quotation")
      setQuoteLink((link) => ({ id, visit: link.visit + 1 }));

    workspace.current?.showMain();
    window.requestAnimationFrame(() =>
      tabs.current
        ?.querySelector<HTMLElement>('[aria-selected="true"]')
        ?.focus({ preventScroll: true }),
    );
  }

  return (
    <PlanningPreviewContext.Provider value={showPreview}>
      <WorkspaceDialog
        ref={workspace}
        title="My event"
        icon="calendar"
        context={[booking?.eventType, organizerName || booking?.organizerName]
          .filter(Boolean)
          .join(" · ")}
        sidebar={
          renderChat && (
            <>
              <div
                ref={chat}
                className="customer-preview-chat"
                hidden={!!preview}
              >
                {renderChat((id) => show("quotation", id))}
              </div>
              {preview && day && (
                <CustomerPlanningPreview
                  key={`${day.id}-${preview.entity}-${preview.id}`}
                  bookingId={bookingId}
                  day={day}
                  selection={preview}
                  onChat={showChat}
                  onDetails={showDetails}
                />
              )}
            </>
          )
        }
        onSidebarReturn={preview ? showChat : undefined}
        sidebarIcon="message"
        sidebarLabel="Chat"
        returnLabel="Details"
        className={`customer-event-window${preview ? " customer-event-preview-open" : ""}`}
        initialFocus={tabs}
        onClose={onClose}
        closeLabel="Close event details"
        busy={planningLocked}
      >
        <div className="event-tabs" id={panelId} ref={tabs} tabIndex={-1}>
          <Tabs
            role="tablist"
            aria-label="Event information"
            items={items}
            active={view}
            onChange={(next) => {
              if (next === "details" || next === "quotation") show(next);
            }}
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
                        onPaymentConfirmed={onPaymentConfirmed}
                      />
                    </div>
                  </div>
                  <div ref={setFooter} />
                </>
              ) : (
                <>
                  {children}
                  {booking && (
                    <CustomerEventDetails
                      booking={booking}
                      initialDayId={day?.id}
                      onBusyChange={setPlanningBusy}
                      onEditingChange={handleEditingChange}
                      onSaved={onBookingSaved}
                      onPaymentConfirmed={onPaymentConfirmed}
                      preparation={preparation}
                      onSelectedDayChange={(id) => {
                        setDayId(id);
                        setPreview(undefined);
                      }}
                      onViewQuotation={() => show("quotation")}
                    />
                  )}
                </>
              ))}
          </div>
        ))}
      </WorkspaceDialog>
    </PlanningPreviewContext.Provider>
  );
}
