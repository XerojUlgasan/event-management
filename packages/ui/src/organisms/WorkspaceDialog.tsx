import {
  useId,
  useImperativeHandle,
  useEffect,
  useSyncExternalStore,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { Button } from "../atoms/Button";
import { Icon, type IconName } from "../atoms/Icon";
import { ModalSurface } from "./ModalSurface";

const narrow = "(max-width: 679px)";

function subscribeToWidth(onChange: () => void) {
  const query = window.matchMedia(narrow);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
}

const mobileWidth = () => window.matchMedia(narrow).matches;

export type WorkspaceDialogHandle = {
  showMain: () => void;
  showSidebar: () => void;
};

export function WorkspaceDialog({
  ref,
  title,
  icon,
  context,
  children,
  sidebar,
  sidebarLabel,
  onSidebarReturn,
  sidebarIcon,
  returnLabel,
  onClose,
  closeLabel = "Close dialog",
  className = "",
  mainClassName,
  labelledBy,
  initialFocus,
  busy,
}: {
  ref?: Ref<WorkspaceDialogHandle>;
  title: string;
  icon: IconName;
  context?: ReactNode;
  children: ReactNode;
  sidebar?: ReactNode;
  sidebarLabel: string;
  /** When the sidebar temporarily shows a preview, restore its usual content. */
  onSidebarReturn?: () => void;
  sidebarIcon: IconName;
  returnLabel: string;
  onClose: () => void;
  closeLabel?: string;
  className?: string;
  mainClassName?: string;
  labelledBy?: string;
  initialFocus?: RefObject<HTMLElement | null>;
  busy?: boolean;
}) {
  const id = useId();
  const [full, setFull] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileSide, setMobileSide] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const expand = useRef<HTMLButtonElement>(null);
  const sizeLabel = full ? "Restore window" : "Full screen";

  const mobile = useSyncExternalStore(
    subscribeToWidth,
    mobileWidth,
    () => false,
  );

  useImperativeHandle(
    ref,
    () => ({
      showMain() {
        setMobileSide(false);
      },
      showSidebar() {
        setCollapsed(false);

        if (mobile) {
          setMobileSide(true);
          toggle.current?.focus({ preventScroll: true });
        }
      },
    }),
    [mobile],
  );

  const sideVisible = !!sidebar && (mobile ? mobileSide : !collapsed);
  const [visited, setVisited] = useState(false);
  useEffect(() => {
    if (sideVisible) setVisited(true);
  }, [sideVisible]);

  function dismiss() {
    if (sidebar && mobileSide && mobile) {
      setMobileSide(false);
      toggle.current?.focus();
    } else if (full) {
      setFull(false);
      expand.current?.focus();
    } else if (!busy) onClose();
  }

  return (
    <ModalSurface
      className={`ui-workspace ${className}`}
      aria-labelledby={labelledBy ?? id}
      onClose={dismiss}
      initialFocus={initialFocus}
      data-expanded={full || undefined}
      data-collapsed={collapsed || !sidebar || undefined}
      data-mobile-side={(!!sidebar && mobileSide) || undefined}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          (event.target as Element).closest("dialog") !== event.currentTarget
        )
          return;

        event.preventDefault();

        if (!event.repeat) dismiss();
      }}
    >
      <header className="ui-workspace-head">
        <div>
          <Icon name={icon} size={20} />
          <strong id={id}>{title}</strong>
          {context && <small>{context}</small>}
        </div>
        {sidebar && (
          <Button
            ref={toggle}
            variant="plain"
            className="ui-workspace-toggle"
            aria-controls={id + "-side"}
            aria-expanded={sideVisible}
            onClick={() =>
              mobile
                ? setMobileSide(!mobileSide)
                : onSidebarReturn && sideVisible
                  ? onSidebarReturn()
                  : setCollapsed(!collapsed)
            }
          >
            <span>
              <Icon name={sidebarIcon} size={17} />
              {sidebarLabel}
            </span>
            <span>
              <Icon name="chevronLeft" size={17} />
              {returnLabel}
            </span>
          </Button>
        )}
        <Button
          ref={expand}
          variant="plain"
          icon={full ? "restore" : "expand"}
          aria-label={sizeLabel}
          title={sizeLabel}
          onClick={() => setFull(!full)}
        />
        <Button
          variant="plain"
          className="modal-close"
          icon="close"
          aria-label={closeLabel}
          title={closeLabel}
          disabled={busy}
          onClick={onClose}
        />
      </header>
      <div className="ui-workspace-body">
        <div className={`ui-workspace-main ${mainClassName ?? ""}`}>
          {children}
        </div>
        {sidebar && (
          <aside
            className="ui-workspace-side"
            id={id + "-side"}
            aria-label={sidebarLabel}
          >
            {(sideVisible || visited) && sidebar}
          </aside>
        )}
      </div>
    </ModalSurface>
  );
}
