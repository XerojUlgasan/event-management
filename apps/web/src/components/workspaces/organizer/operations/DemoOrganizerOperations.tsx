import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import {
  Badge,
  Button,
  Input,
  ListingCard,
  MonthCalendar,
  Panel,
  Textarea,
} from "@event-management/ui";
import {
  organizerBookingHref,
  organizerConversationHref,
  organizerRecordSelection,
} from "../../../../lib/navigation/salikha-routes";
import { getDemoListings } from "../../../../demo/salikha/catalog";
import {
  operationSamples,
  emptyOperationSample,
} from "../../../../demo/salikha/operations";
import {
  getDemoInquiries,
  markDemoInquiryReviewed,
  subscribeDemoOrganizers,
} from "../../../../lib/services/salikha/organizers";
import type {
  DemoInquiry,
  DemoOrganizer,
} from "../../../../demo/salikha/organizers";

export type DemoOperationSection =
  "bookings" | "messages" | "calendar" | "customers" | "ai";

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="demo-muted">{children}</p>;
}

function inquiryDate(date: string) {
  const instant = new Date(date);

  return Number.isFinite(instant.getTime())
    ? calendarDateInTimeZone(instant, "Asia/Manila")
    : "";
}

function dateLabel(date: string) {
  const key = inquiryDate(date);

  if (!key) return "Date unavailable";

  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${key}T00:00:00Z`));
}

export function DemoOrganizerOperations({
  organizer,
  section,
  workspaceHref,
  inquiryId,
}: {
  organizer: DemoOrganizer;
  section: DemoOperationSection;
  workspaceHref: string;
  inquiryId?: string;
}) {
  const sample = operationSamples[organizer.id] ?? emptyOperationSample;
  const [inquiries, setInquiries] = useState<DemoInquiry[]>([]);
  const [selectedInquiry, setSelectedInquiry] = useState<string | null>(
    inquiryId ?? null,
  );
  const [selectedConversation, setSelectedConversation] = useState<
    string | null
  >(null);
  const [search, setSearch] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sentMessages, setSentMessages] = useState<Record<string, string[]>>(
    {},
  );
  const [quotation, setQuotation] = useState(false);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [month, setMonth] = useState("2026-12");
  const [date, setDate] = useState("");

  useEffect(() => {
    const refresh = () => setInquiries(getDemoInquiries(organizer.id));

    const initial = getDemoInquiries(organizer.id);
    setInquiries(initial);

    const firstDate = initial
      .map((item) => inquiryDate(item.date))
      .find(Boolean);

    setMonth((firstDate || inquiryDate(new Date().toISOString())).slice(0, 7));
    setDate("");

    return subscribeDemoOrganizers(refresh);
  }, [organizer.id]);

  useEffect(() => {
    const syncSelection = () => {
      const { pathname, search } = window.location;
      setSelectedInquiry(
        organizerRecordSelection("bookings", pathname, search, workspaceHref),
      );
      setSelectedConversation(
        organizerRecordSelection("messages", pathname, search, workspaceHref),
      );
      setQuotation(false);
    };

    syncSelection();
    window.addEventListener("popstate", syncSelection);

    return () => window.removeEventListener("popstate", syncSelection);
  }, [organizer.id, section, inquiryId, workspaceHref]);

  const conversationList = useMemo(() => {
    return [
      ...inquiries.map(({ id, name, event, details }) => ({
        id,
        name,
        subject: event,
        message: details,
      })),
      ...sample.conversations.filter(
        ({ name }) => !inquiries.some((item) => item.name === name),
      ),
    ];
  }, [sample, inquiries]);

  const inquiry =
    selectedInquiry === null
      ? inquiries[0]
      : inquiries.find((item) => item.id === selectedInquiry);

  const inquiryListing =
    inquiry?.collection && inquiry.listingSlug
      ? getDemoListings(organizer, inquiry.collection).find(
          ({ slug }) => slug === inquiry.listingSlug,
        )
      : undefined;

  const conversation =
    selectedConversation === null
      ? conversationList[0]
      : conversationList.find(
          (item) => (item.id ?? item.name) === selectedConversation,
        );

  const conversationKey = conversation
    ? (conversation.id ?? conversation.name)
    : "";
  const draft = drafts[conversationKey] ?? "";

  const setDraft = (value: string) =>
    setDrafts((current) => ({ ...current, [conversationKey]: value }));

  const counts = inquiries.reduce<Record<string, number>>((acc, item) => {
    const key = inquiryDate(item.date);

    if (key) acc[key] = (acc[key] ?? 0) + 1;

    return acc;
  }, {});

  const matchingDates = inquiries.filter((item) =>
    date
      ? inquiryDate(item.date) === date
      : inquiryDate(item.date).startsWith(month),
  );

  const messageHref = (id: string) =>
    organizerConversationHref(workspaceHref, id);

  const bookingHref = (id: string) => organizerBookingHref(workspaceHref, id);

  const selectRecord = (
    event: MouseEvent<HTMLAnchorElement>,
    href: string,
    select: () => void,
  ) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;

    event.preventDefault();

    if (`${window.location.pathname}${window.location.search}` !== href)
      window.history.pushState(null, "", href);

    select();
  };

  if (section === "bookings")
    return (
      <div className="demo-grid">
        <Panel
          title="Booking inquiries"
          description="Select an inquiry to review its details."
        >
          <div className="demo-stack">
            {inquiries.length ? (
              inquiries.map((item) => (
                <a
                  key={item.id}
                  href={bookingHref(item.id)}
                  className={`button button-${inquiry?.id === item.id ? "secondary" : "light"}`}
                  aria-current={inquiry?.id === item.id ? "page" : undefined}
                  onClick={(event) =>
                    selectRecord(event, bookingHref(item.id), () => {
                      setSelectedInquiry(item.id);
                      setQuotation(false);
                    })
                  }
                >
                  <span>
                    {item.event} · {item.name}
                  </span>{" "}
                  <Badge tone={item.status === "new" ? "gold" : "success"}>
                    {item.status === "new" ? "New" : "Reviewed"}
                  </Badge>
                </a>
              ))
            ) : (
              <Empty>
                No inquiries yet. New customer inquiries will appear here.
              </Empty>
            )}
          </div>
        </Panel>
        <Panel
          title="Inquiry details"
          description="Inquiry review is separate from booking confirmation and date reservations."
        >
          {inquiry ? (
            <div className="demo-stack">
              <div>
                <Badge tone={inquiry.status === "new" ? "gold" : "success"}>
                  {inquiry.status === "new" ? "New inquiry" : "Reviewed"}
                </Badge>
                <h3>{inquiry.event}</h3>
                <p>
                  {inquiry.name} · Received {dateLabel(inquiry.date)}
                </p>
                {inquiry.listingSlug && (
                  <p>
                    <strong>Listing</strong>{" "}
                    {inquiryListing?.title ?? inquiry.listingSlug}
                  </p>
                )}
                <p>{inquiry.details}</p>
              </div>
              <div className="demo-actions">
                <a href={messageHref(inquiry.id)}>Open conversation</a>
                {inquiry.status === "new" && (
                  <Button
                    size="small"
                    variant="secondary"
                    onClick={() => markDemoInquiryReviewed(inquiry.id)}
                  >
                    Mark reviewed
                  </Button>
                )}
                <Button
                  size="small"
                  variant="secondary"
                  onClick={() => setQuotation(true)}
                >
                  Prepare quotation
                </Button>
              </div>
              {quotation && (
                <p role="status">
                  Quotation preparation was simulated in this workspace.
                </p>
              )}
            </div>
          ) : (
            <Empty>
              {selectedInquiry !== null
                ? "This inquiry is unavailable."
                : "Select an inquiry to see its details."}
            </Empty>
          )}
        </Panel>
      </div>
    );

  if (section === "messages")
    return (
      <div className="demo-grid">
        <Panel
          title="Conversations"
          description="Customer conversations for this business."
        >
          <div className="demo-stack">
            {conversationList.length ? (
              conversationList.map((item) => (
                <a
                  key={item.id ?? item.name}
                  href={messageHref(item.id ?? item.name)}
                  className={`button button-${conversation === item ? "secondary" : "light"}`}
                  aria-current={conversation === item ? "page" : undefined}
                  onClick={(event) =>
                    selectRecord(
                      event,
                      messageHref(item.id ?? item.name),
                      () => {
                        setSelectedConversation(item.id ?? item.name);
                      },
                    )
                  }
                >
                  {item.name} · {item.subject}
                </a>
              ))
            ) : (
              <Empty>No conversations yet.</Empty>
            )}
          </div>
        </Panel>
        <Panel
          title={conversation?.name ?? "Conversation"}
          description={conversation?.subject}
        >
          {conversation ? (
            <div className="demo-stack">
              <p>
                <strong>{conversation.name}:</strong> {conversation.message}
              </p>
              {(sentMessages[conversation.id ?? conversation.name] ?? []).map(
                (message, index) => (
                  <p key={`${index}-${message}`}>
                    <strong>You:</strong> {message}
                  </p>
                ),
              )}
              <form
                className="demo-stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  const message = draft.trim();

                  if (!message) return;

                  const conversationKey = conversation.id ?? conversation.name;

                  setSentMessages((current) => ({
                    ...current,
                    [conversationKey]: [
                      ...(current[conversationKey] ?? []),
                      message,
                    ],
                  }));
                  setDraft("");
                }}
              >
                <Textarea
                  aria-label="Message"
                  placeholder="Write a demo reply"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                />
                <div>
                  <Button type="submit" disabled={!draft.trim()}>
                    Send demo reply
                  </Button>
                </div>
                <small className="demo-muted">
                  Demo replies stay on this page.
                </small>
              </form>
            </div>
          ) : (
            <Empty>
              {selectedConversation !== null
                ? "This conversation is unavailable."
                : "Select a conversation to view messages."}
            </Empty>
          )}
        </Panel>
      </div>
    );

  if (section === "calendar")
    return (
      <div className="demo-grid">
        <MonthCalendar
          month={month}
          onMonthChange={(value) => {
            setMonth(value);
            setDate("");
          }}
          selectedDate={date}
          onDateSelect={(value) => setDate(value === date ? "" : value)}
          counts={counts}
          countLabel="inquiry"
          caption="Dates when this business received inquiries."
        />
        <Panel
          title={date ? dateLabel(date) : "Received inquiries"}
          description={
            date ? "Inquiries for the selected date" : "Inquiries in this month"
          }
        >
          <div className="demo-stack demo-calendar-records">
            {matchingDates.length ? (
              matchingDates.map((item) => (
                <ListingCard
                  key={item.id}
                  title={item.event}
                  titleAs="span"
                  description={`${item.name} · ${dateLabel(item.date)}`}
                  metadata="View inquiry"
                  icon="calendar"
                  link={{ href: bookingHref(item.id), label: "View inquiry" }}
                />
              ))
            ) : (
              <Empty>No inquiries received in this selection.</Empty>
            )}
          </div>
        </Panel>
      </div>
    );

  if (section === "customers")
    return (
      <Panel
        title="Customers"
        description="People who have contacted this business."
      >
        <div className="demo-stack">
          <Input
            aria-label="Search customers"
            placeholder="Search customers"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {conversationList.filter((item) =>
            item.name.toLowerCase().includes(search.toLowerCase()),
          ).length ? (
            <div className="demo-grid demo-customer-records">
              {conversationList
                .filter((item) =>
                  item.name.toLowerCase().includes(search.toLowerCase()),
                )
                .map((item) => (
                  <ListingCard
                    key={item.id ?? item.name}
                    title={item.name}
                    description={item.subject}
                    metadata="View conversation"
                    icon="users"
                    link={{
                      href: messageHref(item.id ?? item.name),
                      label: "View conversation",
                    }}
                  />
                ))}
            </div>
          ) : (
            <Empty>
              {conversationList.length
                ? "No customers match your search."
                : "No customers yet. People who inquire will appear here."}
            </Empty>
          )}
        </div>
      </Panel>
    );

  return (
    <Panel
      title="Test your AI agent"
      description="Try a sample answer based on this business’s catalog."
    >
      <div className="demo-stack">
        <p>
          Ask about packages or services to preview the agent’s sample response.
        </p>
        <form
          className="demo-stack"
          onSubmit={(event) => {
            event.preventDefault();

            if (question.trim()) setAnswer(sample.ai);
          }}
        >
          <Textarea
            aria-label="Ask the demo agent"
            placeholder="What can you recommend for my event?"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
          />
          <div>
            <Button type="submit" disabled={!question.trim()}>
              Try sample response
            </Button>
          </div>
        </form>
        {answer && (
          <div className="demo-record" role="status">
            <strong>Sample response</strong>
            <p>{answer}</p>
          </div>
        )}
        <p className="demo-muted">
          This is a fixed demonstration response; it does not call an AI
          service.
        </p>
      </div>
    </Panel>
  );
}
