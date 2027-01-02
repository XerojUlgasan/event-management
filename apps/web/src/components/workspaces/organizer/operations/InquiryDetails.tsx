import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import {
  WorkspaceDialog,
  type WorkspaceDialogHandle,
  Button,
  Tabs,
} from "@event-management/ui";
import {
  type ReactNode,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { getOrganizerInquiry } from "../../../../lib/data/booking-requests/organizer-operations";
import {
  organizerPreparationHref,
  organizerWorkspaceHref,
} from "../../../../lib/navigation/salikha-routes";
import { bookingProgress } from "../../../../lib/utils/booking-requests/booking-progress";
import { firstName } from "../../../../lib/utils/formatting/name";
import type { QuotationDraftNavigation } from "../../../quotations/QuotationComposer";
import {
  PlanningPreviewContext,
  type PlanningPreview,
} from "../../../booking-requests/planning-preview";
import { PlanningPreviewPanel } from "./PlanningPreviewPanel";
import { BookingProgress } from "./BookingProgress";
import InquiryConfirmationPanel from "./InquiryConfirmationPanel";
import type { DayEditorNavigation } from "../../../booking-requests/InquiryDayEditor";
import { InquiryQuotations } from "./InquiryQuotations";
import InquiryWorkflowPanel from "./InquiryWorkflowPanel";
import { InquiryRecord, InquirySummary } from "./OrganizerInquiryViews";
import { useBookingConfirmation } from "./use-booking-confirmation";
import "../../../../styles/workspaces/organizer/event-details.css";

export type InquiryDetailsTab = "overview" | "planning" | "quotes" | "booking";

export function InquiryDetails({
  organizerId,
  organizerSlug,
  inquiry,
  chat,
  canQuote,
  initialTab = "overview",
  initialEventDayId,
  onClose,
  onChange,
}: {
  organizerId: string;
  organizerSlug: string;
  inquiry: Awaited<ReturnType<typeof getOrganizerInquiry>>;
  canQuote?: boolean;
  chat?: ReactNode;
  initialTab?: InquiryDetailsTab;
  initialEventDayId?: string;
  onClose: () => void;
  onChange: () => void;
}) {
  const workspace = useRef<WorkspaceDialogHandle>(null);
  const [preview, setPreview] = useState<PlanningPreview>();
  const tabId = useId();
  const panels = [
    { value: "overview", label: "Overview" },
    { value: "planning", label: "Planning" },
    ...(canQuote
      ? [
          { value: "quotes", label: "Quotes" },
          { value: "booking", label: "Booking" },
        ]
      : []),
  ];
  const [tab, setTab] = useState<string>(initialTab);
  const [visited, setVisited] = useState(new Set([tab]));
  const [tabRequest, setTabRequest] = useState<{ tab: string }>();
  const [confirmationVersion, setConfirmationVersion] = useState(0);
  const [workflowVersion, setWorkflowVersion] = useState(0);
  const [planningRevision, setPlanningRevision] = useState(0);
  const quotationDraft = useRef<QuotationDraftNavigation>(null);
  const dayEditor = useRef<DayEditorNavigation>(null);
  const [composing, setComposing] = useState(false);
  const { bookingRequest } = inquiry;
  const terminal = inquiryTerminalState(bookingRequest);
  const customer = bookingRequest.inquiryDetails.contact.name;
  const customerName = customer?.trim() ? firstName(customer) : undefined;
  const [selectedDayId, setSelectedDayId] = useState(
    initialEventDayId ?? bookingRequest.eventDays[0]?.id,
  );

  const leaveQuotation = useCallback((proceed: () => void) => {
    if (quotationDraft.current) quotationDraft.current.requestLeave(proceed);
    else proceed();
  }, []);

  const inquiryId = bookingRequest.id;

  const confirmation = useBookingConfirmation({
    organizerId,
    inquiryId,
    enabled: !!canQuote,
    refreshVersion: `${confirmationVersion}:${bookingRequest.updatedAt}`,
    onConfirmed: () => {
      setWorkflowVersion((version) => version + 1);
      setPlanningRevision((version) => version + 1);
      onChange();
    },
  });

  const activeTab = panels.some(({ value }) => value === tab)
    ? tab
    : "overview";

  const canOpenPreparation =
    canQuote &&
    bookingRequest.status !== "cancelled" &&
    bookingRequest.status !== "declined";

  useLayoutEffect(() => {
    if (tabRequest)
      document
        .getElementById(`${tabId}-${tabRequest.tab}`)
        ?.focus({ preventScroll: true });
  }, [tabId, tabRequest]);

  function openTab(value: string) {
    if (value === "booking" || value === "quotes") {
      setConfirmationVersion((version) => version + 1);
    }

    setPreview(undefined);
    setTab(value);
    setVisited((previous) =>
      previous.has(value) ? previous : new Set([...previous, value]),
    );
  }

  function openLinkedTab(value: string) {
    setTabRequest({ tab: value });
    openTab(value);
  }

  function openPlanning(dayId?: string) {
    if (dayId) setSelectedDayId(dayId);

    openLinkedTab("planning");
  }

  function refreshConfirmation() {
    setConfirmationVersion((version) => version + 1);
    onChange();
  }

  return (
    <PlanningPreviewContext.Provider
      value={(item) => {
        setPreview(item);
        workspace.current?.showSidebar();
      }}
    >
      <InquiryWorkflowPanel
        organizerSlug={organizerSlug}
        organizerId={organizerId}
        inquiryId={inquiryId}
        eventType={bookingRequest.eventType?.trim() || "Event inquiry"}
        selectedDayId={selectedDayId}
        onSelectDay={setSelectedDayId}
        customerName={customerName}
        editorNavigationRef={dayEditor}
        refreshVersion={`${workflowVersion}:${inquiryTerminalState(bookingRequest)}`}
        onChange={() => {
          setPlanningRevision((version) => version + 1);
          refreshConfirmation();
        }}
        record={
          <InquiryRecord
            inquiry={bookingRequest}
            catalogPreview={inquiry.catalogPreview}
          />
        }
      >
        {({ overview, planning, workflow, saving }) => (
          <WorkspaceDialog
            ref={workspace}
            onSidebarReturn={preview ? () => setPreview(undefined) : undefined}
            title="Event details"
            icon="calendar"
            context={
              <span className="event-drawer-context">
                {[bookingRequest.eventType?.trim(), customer?.trim()]
                  .filter(Boolean)
                  .join(" · ") || "Customer name unavailable"}
              </span>
            }
            sidebar={
              <>
                <div className="planning-chat" hidden={!!preview}>
                  {chat}
                </div>
                {preview && (
                  <PlanningPreviewPanel
                    key={`${preview.entity}:${preview.id}`}
                    item={preview}
                    organizerSlug={organizerSlug}
                    onChat={() => setPreview(undefined)}
                  />
                )}
              </>
            }
            sidebarLabel="Chat"
            sidebarIcon="message"
            returnLabel="Details"
            onClose={() => {
              if (saving || confirmation.pending) return;

              if (activeTab === "planning" && dayEditor.current)
                dayEditor.current.requestLeave(onClose);
              else if (activeTab === "quotes") leaveQuotation(onClose);
              else onClose();
            }}
            className="event-workspace"
            mainClassName="inquiry-drawer organizer-event-details"
          >
            <Tabs
              role="tablist"
              aria-label="Event details"
              className="event-drawer-tabs"
              items={panels.map((item) => ({
                ...item,
                id: `${tabId}-${item.value}`,
                panelId: `${tabId}-panel-${item.value}`,
              }))}
              active={activeTab}
              onChange={(value) => {
                if (value === activeTab || saving || confirmation.pending)
                  return;

                const proceed = () => openTab(value);

                if (activeTab === "planning" && dayEditor.current) {
                  dayEditor.current.requestLeave(proceed);
                } else if (activeTab === "quotes") {
                  leaveQuotation(proceed);
                } else {
                  proceed();
                }
              }}
            />
            {panels.map(({ value }) => (
              <div
                key={value}
                role="tabpanel"
                tabIndex={0}
                hidden={activeTab !== value}
                className="event-drawer-panel"
                id={`${tabId}-panel-${value}`}
                aria-labelledby={`${tabId}-${value}`}
              >
                {value === "overview" && (
                  <div className="event-overview-grid">
                    <InquirySummary
                      inquiry={bookingRequest}
                      catalogPreview={inquiry.catalogPreview}
                    />
                    {overview}
                  </div>
                )}
                {value === "planning" && visited.has(value) && planning}
                {value === "quotes" && canQuote && activeTab === value && (
                  <div className="booking-quote-workspace">
                    <InquiryQuotations
                      key={inquiryId}
                      inquiry={bookingRequest}
                      organizerId={organizerId}
                      workflow={workflow}
                      planningRevision={planningRevision}
                      onChange={() => {
                        setWorkflowVersion((version) => version + 1);
                        refreshConfirmation();
                      }}
                      readOnly={!!terminal && terminal !== "confirmed"}
                      onOpenPlanning={(dayId) => {
                        setWorkflowVersion((version) => version + 1);
                        openPlanning(dayId);
                      }}
                      draftNavigationRef={quotationDraft}
                      onEditingChange={setComposing}
                    />
                  </div>
                )}
                {value === "booking" && visited.has(value) && (
                  <InquiryConfirmationPanel
                    confirmation={confirmation}
                    customerName={customerName}
                    terminal={terminal}
                    onOpenPlanning={openPlanning}
                    preparationHref={
                      canOpenPreparation
                        ? organizerPreparationHref(
                            organizerWorkspaceHref(organizerId),
                            inquiryId,
                          )
                        : undefined
                    }
                    onOpenQuotes={() => openLinkedTab("quotes")}
                  />
                )}
              </div>
            ))}
            <footer className="event-workspace-footer">
              <BookingProgress
                progress={bookingProgress(
                  Date.now(),
                  workflow,
                  confirmation.data,
                  terminal,
                )}
                composing={activeTab === "quotes" && composing}
              />
              {activeTab === "overview" && (
                <Button
                  onClick={() => openPlanning()}
                  disabled={saving || confirmation.pending}
                >
                  Open planning
                </Button>
              )}
            </footer>
          </WorkspaceDialog>
        )}
      </InquiryWorkflowPanel>
    </PlanningPreviewContext.Provider>
  );
}
