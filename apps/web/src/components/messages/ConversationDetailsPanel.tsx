import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Button, Drawer } from "@event-management/ui";

const sidebarQuery = "(min-width: 1100px)";

const sidebarFits = () => window.matchMedia(sidebarQuery).matches;

const renderDrawer = () => false;

function subscribeToSidebarWidth(listener: () => void) {
  const query = window.matchMedia(sidebarQuery);
  query.addEventListener("change", listener);

  return () => query.removeEventListener("change", listener);
}

type DetailsPanelProps = {
  id: string;
  onClose: () => void;
  children: ReactNode;
};

function DetailsSidebar({ id, onClose, children }: DetailsPanelProps) {
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement;
    close.current?.focus({ preventScroll: true });

    return () => {
      if (
        opener instanceof HTMLElement &&
        opener.isConnected &&
        document.activeElement === document.body
      )
        opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div
      id={id}
      className="conversation-details-sidebar"
      role="complementary"
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="conversation-details-sidebar-head">
        <h2 id={`${id}-title`}>Event details</h2>
        <Button
          ref={close}
          type="button"
          variant="plain"
          size="icon"
          icon="close"
          aria-label="Close event details"
          onClick={onClose}
        />
      </header>
      <div className="conversation-details-sidebar-body">{children}</div>
    </div>
  );
}

export function ConversationDetailsPanel(props: DetailsPanelProps) {
  const sidebar = useSyncExternalStore(
    subscribeToSidebarWidth,
    sidebarFits,
    renderDrawer,
  );

  return sidebar ? (
    <DetailsSidebar {...props} />
  ) : (
    <div id={props.id} className="conversation-details-drawer-anchor">
      <Drawer
        title="Event details"
        onClose={props.onClose}
        className="conversation-context-drawer"
      >
        {props.children}
      </Drawer>
    </div>
  );
}
