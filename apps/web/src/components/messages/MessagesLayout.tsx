import { Avatar, Button, Icon } from "@event-management/ui";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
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
  desktopView = threadOpen ? "thread" : "inbox",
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
  desktopView?: "inbox" | "draft" | "thread";
  inboxHeader?: (close: ReactNode) => ReactNode;
  inbox: ReactNode;
  inboxRef: Ref<HTMLElement>;
  threadRef?: Ref<HTMLElement>;
  inboxTabIndex?: number;
  inboxClassName?: string;
  threadClassName?: string;
  children: (openInbox: () => void) => ReactNode;
  details?: ReactNode;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const edge = useRef<HTMLDivElement>(null);
  const drawerClose = useRef<HTMLButtonElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const pointerDown = useRef(false);

  const [narrow, setNarrow] = useState(false);

  const [dock, setDock] = useState<boolean | null>(null);
  const [peek, setPeek] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [previous, setPrevious] = useState({ desktopView, threadOpen });

  if (
    previous.desktopView !== desktopView ||
    previous.threadOpen !== threadOpen
  ) {
    setPrevious({ desktopView, threadOpen });
    setDrawer(false);
    setPeek(false);

    setDock(null);
  }

  const docked = modern && !narrow && (dock ?? desktopView === "inbox");
  const drawing = modern && narrow && drawer && threadOpen;
  const hiddenInbox =
    modern && (narrow ? threadOpen && !drawing : !docked && !peek);

  useEffect(() => {
    if (!modern) return;

    const media = window.matchMedia(messagesNarrowQuery);
    function update() {
      setNarrow(media.matches);
      setDrawer(false);
      setPeek(false);
    }
    update();
    media.addEventListener("change", update);

    return () => {
      media.removeEventListener("change", update);
      clearTimeout(hoverTimer.current);
      clearTimeout(closeTimer.current);
    };
  }, [modern]);

  useLayoutEffect(() => {
    if (drawing) drawerClose.current?.focus({ preventScroll: true });
  }, [drawing]);

  const getInbox = () =>
    root.current?.querySelector<HTMLElement>("[data-messages-inbox]");

  function closeDrawer() {
    setDrawer(false);
    const focus = opener.current;
    window.requestAnimationFrame(() => focus?.focus({ preventScroll: true }));
  }

  function openInbox() {
    opener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setDrawer(true);
  }

  function queuePeekClose() {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      const pane = getInbox();

      if (
        pointerDown.current ||
        pane?.matches(":hover") ||
        pane?.contains(document.activeElement) ||
        edge.current?.matches(":hover")
      )
        return;

      setPeek(false);
    }, 240);
  }

  useEffect(() => {
    if (!peek) return;

    function release() {
      pointerDown.current = false;
      queuePeekClose();
    }
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);

    return () => {
      pointerDown.current = false;
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, [peek]);

  const close = drawing && (
    <Button
      ref={drawerClose}
      className="messages-layout-close"
      type="button"
      variant="plain"
      size={inboxHeader ? "icon" : undefined}
      icon="close"
      aria-label="Close conversations"
      onClick={closeDrawer}
    >
      {!inboxHeader && "Close conversations"}
    </Button>
  );

  return (
    <div
      ref={root}
      className={`messages-workspace ${className}${modern ? " messages-workspace-modern" : ""}${threadOpen ? " conversation-open" : ""}`}
      data-docked={modern ? docked : undefined}
      data-peek={modern ? peek : undefined}
      data-inbox-drawer={modern ? drawing : undefined}
      data-thread-open={threadOpen}
      onKeyDown={(event) => {
        if (event.key === "Escape" && drawing) {
          event.stopPropagation();
          closeDrawer();
        } else if (event.key === "Escape" && peek) {
          setPeek(false);

          if (getInbox()?.contains(document.activeElement))
            toggle.current?.focus();
        } else if (event.key === "Tab" && drawing) {
          const controls = getInbox()?.querySelectorAll<HTMLElement>(
            "button:not(:disabled), a[href], select:not(:disabled)",
          );
          const first = controls?.[0];
          const last = controls?.[controls.length - 1];

          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }
      }}
    >
      {modern && (
        <div className="messages-layout-toolbar" inert={drawing}>
          <Button
            ref={toggle}
            type="button"
            size="icon"
            variant="plain"
            icon="menu"
            aria-label={
              docked
                ? "Hide conversations"
                : peek
                  ? "Keep conversations open"
                  : "Show conversations"
            }
            aria-controls={id}
            aria-expanded={docked || peek || drawing}
            onClick={() => {
              if (narrow) {
                openInbox();

                return;
              }

              clearTimeout(hoverTimer.current);
              setDock(!docked);
              setPeek(false);
            }}
          />
        </div>
      )}
      {modern && !narrow && !docked && (
        <div
          ref={edge}
          className="messages-layout-edge"
          aria-hidden="true"
          onPointerEnter={(event) => {
            if (event.pointerType !== "mouse") return;

            clearTimeout(closeTimer.current);
            hoverTimer.current = setTimeout(() => setPeek(true), 140);
          }}
          onPointerLeave={() => {
            clearTimeout(hoverTimer.current);
            queuePeekClose();
          }}
        />
      )}
      {drawing && (
        <div
          className="messages-layout-scrim"
          aria-hidden="true"
          onClick={closeDrawer}
        />
      )}
      <aside
        id={id}
        data-messages-inbox=""
        ref={inboxRef}
        className={`messages-layout-inbox ${inboxClassName}`}
        tabIndex={drawing ? -1 : inboxTabIndex}
        aria-label="Conversations"
        role={drawing ? "dialog" : undefined}
        aria-modal={drawing || undefined}
        inert={hiddenInbox}
        onPointerEnter={
          modern ? () => clearTimeout(closeTimer.current) : undefined
        }
        onPointerLeave={peek ? queuePeekClose : undefined}
        onPointerDown={
          peek
            ? () => {
                pointerDown.current = true;
              }
            : undefined
        }
        onClick={
          drawing
            ? (event) => {
                if (
                  event.button !== 0 ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.altKey ||
                  event.shiftKey
                )
                  return;

                if (
                  event.target instanceof Element &&
                  event.target.closest(
                    ".conversation-row, [data-inbox-selection]",
                  )
                ) {
                  setDrawer(false);
                  window.requestAnimationFrame(() =>
                    root.current
                      ?.querySelector<HTMLElement>(".message-back")
                      ?.focus({ preventScroll: true }),
                  );
                }
              }
            : undefined
        }
        onFocus={peek ? () => clearTimeout(closeTimer.current) : undefined}
        onBlur={peek ? queuePeekClose : undefined}
      >
        {inboxHeader ? inboxHeader(close) : close}
        {inbox}
      </aside>
      <section
        ref={threadRef}
        tabIndex={threadRef ? -1 : undefined}
        className={`messages-layout-thread ${threadClassName}`}
        aria-label="Conversation"
        inert={drawing}
      >
        {children(openInbox)}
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
      <Icon name="arrow" size={16} />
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

export function MessageComposer({
  className = "",
  ...props
}: ComponentPropsWithRef<"form">) {
  return <form className={`message-composer ${className}`} {...props} />;
}
