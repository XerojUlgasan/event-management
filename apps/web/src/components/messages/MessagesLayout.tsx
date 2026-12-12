import { Avatar, Button, Icon } from "@event-management/ui";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  type RefObject,
  useState,
  type ComponentPropsWithRef,
  type ReactNode,
  type Ref,
} from "react";
import "../../styles/messages/messages-layout.css";

export const messagesNarrowQuery = "(max-width: 768px)";

export function MessagesLayout({
  className,
  modern = false,
  threadOpen,
  inboxHeader,
  inbox,
  inboxRef,
  threadRef,
  inboxTabIndex = 0,
  inboxClassName = "",
  threadClassName = "",
  children,
  details,
}: {
  className: string;
  modern?: boolean;
  threadOpen: boolean;
  inboxHeader?: ReactNode;
  inbox: ReactNode;
  inboxRef: Ref<HTMLElement>;
  threadRef?: Ref<HTMLElement>;
  inboxTabIndex?: number;
  inboxClassName?: string;
  threadClassName?: string;
  children: ReactNode;
  details?: ReactNode;
}) {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (!modern) return;

    const media = window.matchMedia(messagesNarrowQuery);

    const update = () => setNarrow(media.matches);

    update();
    media.addEventListener("change", update);

    return () => media.removeEventListener("change", update);
  }, [modern]);

  return (
    <div
      className={`messages-workspace ${className}${modern ? " messages-workspace-modern" : ""}${threadOpen ? " conversation-open" : ""}`}
      data-thread-open={threadOpen}
    >
      <aside
        ref={inboxRef}
        className={`messages-layout-inbox ${inboxClassName}`}
        tabIndex={inboxTabIndex}
        aria-label="Conversations"
        inert={modern && narrow && threadOpen}
      >
        {inboxHeader}
        {inbox}
      </aside>
      <section
        ref={threadRef}
        tabIndex={threadRef ? -1 : undefined}
        className={`messages-layout-thread ${threadClassName}`}
        aria-label="Conversation"
      >
        {children}
      </section>
      {details}
    </div>
  );
}

export function MessageBack({ onClick }: { onClick: () => void }) {
  return (
    <Button
      variant="plain"
      type="button"
      className="message-back"
      onClick={onClick}
      aria-label="Back to conversations"
      title="Back to conversations"
    >
      <Icon name="arrow" size={16} /> Chats
    </Button>
  );
}

export function MessageHeader({
  back,
  initials,
  accent,
  name,
  detail,
  children,
}: {
  back?: ReactNode;
  initials: string;
  accent?: boolean;
  name: string;
  detail: string;
  children?: ReactNode;
}) {
  return (
    <header className="message-thread-head">
      {back}
      <Avatar tone={accent ? "accent" : "default"} initials={initials} />
      <div className="message-thread-title">
        <h2 className="message-thread-name" title={name}>
          {name}
        </h2>
        <small title={detail}>{detail}</small>
      </div>
      {children}
    </header>
  );
}

export function MessageHistory({
  className = "",
  ...props
}: ComponentPropsWithRef<"div">) {
  return (
    <div
      className={`message-thread ${className}`}
      tabIndex={0}
      aria-label="Message history"
      {...props}
    />
  );
}

// Capture before sending so the same composer can move without remounting.
export function useComposerTransition(
  centered: boolean,
  composer: RefObject<HTMLTextAreaElement | null>,
) {
  const position = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (centered || position.current === null) return;

    const form = composer.current?.form;
    const from = position.current;
    position.current = null;

    if (
      form?.animate &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      form.animate(
        [
          {
            transform: `translateY(${from - form.getBoundingClientRect().top}px)`,
          },
          { transform: "translateY(0)" },
        ],
        { duration: 200, easing: "ease-out" },
      );
  }, [centered, composer]);

  return position;
}

export function MessageComposer({
  className = "",
  ...props
}: ComponentPropsWithRef<"form">) {
  return <form className={`message-composer ${className}`} {...props} />;
}
